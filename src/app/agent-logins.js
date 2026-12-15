// @ts-check
// More than one account for a coding agent (HarnessV3-ACP AC3-7). An account is an agent upstream: the Default one
// runs on the agent's usual login; an added one has a folder of its own, which the agent's CLI reads its login,
// settings and sessions from (`acp.home`), or, on Cursor's SDK route, a key of its own. Here accounts are added,
// renamed and removed, and signed in and out the ways each agent's bridge names: a program run in a terminal the
// harness shows (the ways Claude's adapter names; the CLI's own for Grok Build / Cursor and Qoder, and for Codex
// where its app-server can't start), a page in the browser (Codex's app-server; Cursor's SDK, which makes a key; an ACP
// agent's own, which it opens itself), or a key the person pastes (the review of 11-10: Codex's OpenAI API key, handed
// to Codex, which keeps it in its folder; a key an ACP agent reads from a variable, kept sealed in the account's
// environment as a card's variables are — until its sign-in fails or is stopped, which puts back what the variable
// held, or Sign out forgets it). The person signs in on the agent's own page or with their own key: Filament
// never types a credential, keeps none but that variable, and says no key in a log, an operation or an answer.
// One sign-in an account at a time, from the moment it is asked for: one asked for meanwhile is that one.
// Where an agent doesn't say who it runs as itself (Grok Build, Qoder, Antigravity; Claude's adapter before its first
// start), whether someone is signed in is read without a turn — its CLI's status — at start, as a page reads the accounts, at Check now and
// as a sign-in ends, and learnt from its turns and from the sessions it opens for its models: the model picker offers it
// only while someone is (the owner's of 10-30). Where nothing says who, someone signed in is kept as that, and a sign-in
// or a sign-out that ended well is the word where nothing else can tell (the owner's of 11-11: Antigravity's row read
// as not signed in after each sign-in that worked).
import { removeEmptyDirSync, removeTree } from "../files/remove-tree.js";
import { existsSync, mkdirSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { CURSOR_SDK_OFF, KNOWN_AGENTS, accountId, accountStyle, agentKey, agentName, agentTitle, commandLine, cursorSdkHeld, lineVars, signInLine } from "../core/catalogues.js";
import { CANNOT_TELL, notSignedIn, sameIdentity } from "../core/agent-limits.js";
import { placeAgentRoute, withoutUpstreams } from "../core/routing.js";
import { accountIsOff, isAgentUpstream } from "../core/schema.js";
import { providerForBaseUrl, providersOfKeyVar } from "../core/providers.js";
import { agentEnv, resolveAgentCommand } from "../adapters/agents/agent-process.js";
import { SECRET_ENV_RE, isSealed } from "../services/config/secrets.js";
import { changeConfig, failure } from "./config-change.js";

/** A variable's name that ends in a credential's word: what an account added beside another leaves behind of it. */
const CREDENTIAL_NAME = /(?:^|_)(?:API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)$/i;

/** How long a sign-in in the browser waits for the person before it stops by itself. */
export const BROWSER_WAIT_MS = 15 * 60_000;
/** How long a reading of an agent's sign-in serves before a page's read of the accounts reads it again. */
export const SIGN_IN_READ_MS = 60_000;
/**
 * Where what is kept of an agent's sign-in came from: its CLI or its files, its turns and the sessions it opens for its
 * models, a sign-in that ended well, a sign-out that did.
 */
const FROM_STATUS = "status";
const FROM_TURN = "turn";
const FROM_SIGN_IN = "sign-in";
const FROM_SIGN_OUT = "sign-out";

/**
 * A way an agent signs in, as the page offers it: the agent's own name for it and what it says of it; a key's way says
 * so, with its field's label, and the keys Filament keeps that it takes in a pasted one's place (`held`); a page's way
 * that finishes from a browser on another computer says that (`far`), for the command line, which offers it first where
 * no page comes back.
 * @typedef {{ id: string, name: string, description: string, kind?: "key", label?: string, held?: HeldKey[], far?: true }} Way
 */
/**
 * A key Filament keeps for one of its providers that a key's way takes (`heldKeys`): its upstream, and the provider
 * and plan its address is. The key itself never leaves the server.
 * @typedef {{ upstream: string, name: string }} HeldKey
 */
/**
 * A sign-in under way, as the page shows it: in a terminal (the terminal's id), on a page in the browser (its address,
 * and the code Codex asks to be typed there when it gave one; none where the agent opens its page itself), or with a
 * key, being checked. `line`: the same sign-in as a line to run in a terminal instead.
 * @typedef {{ kind: "terminal", way: string, name: string, terminal: string, line: string | null, at: number }
 *   | { kind: "browser", way: string, name: string, url: string | null, code: string | null, line: string | null,
 *       at: number }
 *   | { kind: "key", way: string, name: string, at: number }} SignIn
 */
/** The longest key a field takes. */
const KEY_MAX = 4096;
/**
 * How an account's last sign-in or sign-out ended, until the next one starts. `key-kept`: a pasted key is kept, and
 * nothing here could check it — its next turn tries it.
 * @typedef {{ outcome: "signed-in" | "key-kept" | "signed-out" | "failed" | "cancelled", error: string | null,
 *   at: number }} SignInEnd
 */
/** @typedef {import("../core/ports.js").SignInWay} SignInWay */
/** @typedef {import("../core/agent-limits.js").SignInReading} SignInReading */

/** An account's name as its id ends: `Work Laptop` → `work-laptop`. @param {string} name */
const slugOf = (name) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/**
 * A way as the page reads it: its name and its words, not the program it runs; a key's, its field's label; a page's
 * that finishes from another computer, that it does (the re-read of 11-11: the command line sorts by it, and it was
 * left out here); a key's, the keys Filament keeps that it takes (`heldKeys`).
 * @param {SignInWay} w @param {HeldKey[]} [held] @returns {Way}
 */
const shown = (w, held = []) => ({
  id: w.id,
  name: w.name,
  description: w.description,
  ...(w.kind === "key" ? { kind: w.kind, label: w.label, ...(held.length ? { held } : {}) } : {}),
  ...(w.kind === "browser" && w.far ? { far: /** @type {const} */ (true) } : {}),
});

/** Words a key may be in — an agent's refusal that repeats it — without it. @param {string} words @param {string} key */
const unsaid = (words, key) => (key ? words.split(key).join("••••") : words);

/**
 * @param {{
 *   config: import("../core/ports.js").ConfigStore,
 *   destinationFor: (u: any) => any,
 *   terminal: { create: (o: any) => any, kill: (id: string) => boolean },
 *   accounts: Pick<import("../services/agent-accounts.js").AgentAccounts, "view" | "report" | "signedIn" | "unknown">,
 *   dataDir: string,
 *   adoptModels: (fromId: string, toId: string) => void,
 *   askModels: (upstreamId: string) => Promise<void>,
 *   publish: (upstreamId: string) => void,
 *   log: (level: string, msg: string) => void,
 *   signInOf: (u: any) => Promise<SignInReading>,
 *   saysWho: (u: any) => boolean | null,
 *   platform?: string,
 * }} o
 *   `publish`: an account's sign-in changed (the bus tells the open pages); `adoptModels`: the model cache's adopt;
 *   `askModels`: an agent's models asked for now (its `askAgent`); `signInOf`: an agent upstream's sign-in read without a
 *   turn (detect.js `upstreamLogin`); `saysWho`: whether its agent says who it runs as itself (null: not known before it
 *   first starts)
 */
export function createAgentLogins({ config, destinationFor, terminal, accounts, dataDir, adoptModels, askModels, publish, log, signInOf, saysWho, platform = process.platform }) {
  /** Where the added accounts' folders are made. */
  const root = join(dataDir, "accounts");
  /** @type {Map<string, SignIn & { stop: () => Promise<void> }>} upstream id -> its sign-in under way */
  const pending = new Map();
  /**
   * upstream id -> its sign-in being started: its agent is asked for the page, and nothing is under way yet.
   * @type {Map<string, Promise<{ signIn: SignIn } | { line: string }>>}
   */
  const starting = new Map();
  /** @type {Map<string, SignInEnd>} upstream id -> how its last sign-in or sign-out ended */
  const ended = new Map();
  /**
   * Each agent's newest reading of its sign-in: when it began, what it was read for (its program and variables), and
   * the reading, under way or done.
   * @type {Map<string, { at: number, shape: string, seq: number, reading: Promise<SignInReading> }>}
   */
  const readings = new Map();
  let readSeq = 0;
  /** @type {Set<string>} the upstreams whose agent served a turn since it last refused one for its sign-in */
  const served = new Set();

  /** An agent upstream by id, enabled or not. @param {string} id */
  const upstreamOf = (id) => (config.get().upstreams || []).find((/** @type {any} */ u) => u.id === id && isAgentUpstream(u)) || null;
  /** The bridge that runs an upstream's agent. @param {any} u @returns {import("../core/ports.js").AgentBridge} */
  const bridgeOf = (u) => destinationFor(u).agent;
  /** @param {any} u */
  const workerReady = (u) => {
    const seen = accounts.view(u.id);
    const owner = accounts.view(u.acp.workerFor)?.identity;
    return !!seen?.identity && !seen.signedOut && (!owner || sameIdentity(owner, seen.identity));
  };
  /**
   * Cursor's SDK while its Experimental switch is off, refused in the switch's words before anything reaches Cursor
   * (catalogues.js `cursorSdkHeld`; the bug hunt of 5d57bbe8a: a sign-in, an account added and a sign-out reached it).
   * @param {any} u
   */
  const mustRun = (u) => {
    if (cursorSdkHeld(config.get(), u)) throw failure(400, `${CURSOR_SDK_OFF}.`);
  };
  /**
   * The ways an account signs in, as its bridge names them; `start`: an agent that hasn't said is started to say. A key
   * kept under a variable is kept only under one the configuration seals (its name says KEY, TOKEN, SECRET…): any other
   * would be stored in the clear and read back by the page, so its way is none.
   * @param {any} u @param {boolean} start @returns {Promise<SignInWay[]>}
   */
  const waysOf = async (u, start) => {
    const bridge = bridgeOf(u);
    const ways = bridge.signInWays ? await bridge.signInWays(u, { start }) : [];
    return ways.filter((w) => w.kind !== "key" || !w.variable || SECRET_ENV_RE.test(w.variable));
  };
  /**
   * The keys Filament keeps for its providers that a key's way takes in a pasted one's place (core/providers.js
   * `keyVars`): each upstream at an address of a provider whose own tools read their key under the way's variable — GLM
   * Agent's `Z_AI_API_KEY`, the Z.AI provider's key — whose key opens here. The key goes from the configuration to the
   * agent's environment, never to the page, the command line or an agent's model.
   * @param {SignInWay} w @returns {(HeldKey & { key: string })[]}
   */
  const heldKeys = (w) => {
    if (w.kind !== "key" || !w.variable) return [];
    const of = new Set(providersOfKeyVar(w.variable).map((p) => p.id));
    if (!of.size) return [];
    return (config.get().upstreams || []).flatMap((/** @type {any} */ x) => {
      const at = isAgentUpstream(x) ? null : providerForBaseUrl(String(x.baseUrl || ""));
      const key = typeof x.apiKey === "string" ? x.apiKey.trim() : "";
      const usable = !!key && !isSealed(key) && key.length <= KEY_MAX && !/\s/.test(key);
      return at && of.has(at.provider.id) && usable ? [{ upstream: String(x.id), name: `${at.provider.name}, ${at.plan.label}`, key }] : [];
    });
  };
  /** A way as the page reads it, with the keys Filament keeps that it takes. @param {SignInWay} w @returns {Way} */
  const offered = (w) => shown(w, heldKeys(w).map(({ upstream, name }) => ({ upstream, name })));
  /** An account's folder, where it has one. @param {any} u */
  const homeOf = (u) => String(u?.acp?.home || "").trim();
  /**
   * The account's folder as the variable its CLI reads, and what such an account also starts with, for a line to copy
   * (`lineVars`): the line runs as the terminal does.
   * @param {any} u @returns {Record<string, string>}
   */
  const homeVars = (u) => lineVars(u);
  /** A folder Filament made: inside `<data dir>/accounts`. @param {string} home */
  const madeHere = (home) => {
    const r = relative(root, home);
    return !!home && !!r && !r.startsWith("..") && !isAbsolute(r);
  };

  /** Those waiting for an account's sign-in to end (`endOf`), by upstream id. @type {Map<string, Set<(e: SignInEnd) => void>>} */
  const waiting = new Map();

  /** @param {string} id @param {SignInEnd["outcome"]} outcome @param {string | null} error */
  function end(id, outcome, error) {
    const e = { outcome, error, at: Date.now() };
    ended.set(id, e);
    publish(id);
    for (const tell of [...(waiting.get(id) || [])]) tell(e);
  }

  /**
   * How the sign-in an account began at `since` (its SignIn's `at`) ends: at once where it has, else as it does — or
   * null past `ms`, as where its account went meanwhile, which nothing ends.
   * @param {string} id @param {number} since @param {number} ms @returns {Promise<SignInEnd | null>}
   */
  function endOf(id, since, ms) {
    const was = ended.get(id);
    if (was && was.at >= since) return Promise.resolve(was);
    return new Promise((resolve) => {
      const set = waiting.get(id) ?? new Set();
      waiting.set(id, set);
      /** @param {SignInEnd | null} e */
      const tell = (e) => {
        clearTimeout(timer);
        set.delete(tell);
        if (!set.size && waiting.get(id) === set) waiting.delete(id);
        resolve(e);
      };
      const timer = setTimeout(() => tell(null), ms);
      timer.unref?.();
      set.add(tell);
    });
  }

  /**
   * The ways an account signs in with a key, as known without starting its agent: each kept in its environment under a
   * variable the configuration seals, or handed to its agent itself. None where its agent has not said yet.
   * @param {string} id @returns {Promise<{ way: string, name: string, label: string, variable: string | null }[]>}
   */
  async function keyWays(id) {
    const u = upstreamOf(id);
    if (!u || u.enabled === false || cursorSdkHeld(config.get(), u)) return [];
    return (await waysOf(u, false)).flatMap((w) => (w.kind === "key" ? [{ way: w.id, name: w.name, label: w.label, variable: w.variable ? String(w.variable) : null }] : []));
  }

  /**
   * Why an agent keeps one account, where it does: neither a folder its CLI reads nor a key of its own. An agent
   * Filament doesn't know (one of ACP's registry, one made by hand) may keep more, but Filament knows no way to.
   * @param {any} u @returns {string | null}  null where it can add more
   */
  function oneAccount(u) {
    if (accountStyle(u)) return null;
    return KNOWN_AGENTS.some((a) => a.id === agentKey(u))
      ? `${agentTitle(u)} keeps one login on a computer: its CLI reads it from one place, with no setting for a folder of its own`
      : `${agentTitle(u)} runs on the login it keeps itself: Filament knows no way to give it a second account`;
  }

  /**
   * An account added beside an agent's (HarnessV3-ACP AC3-7): a copy of the agent's upstream — its command,
   * arguments, environment and settings — named `<agent> · <name>`, with a folder of its own under the data folder
   * (none on Cursor's SDK route, which starts with no key), its route placed as detection places an agent's, and its
   * agent's model list to start from. It isn't signed in: the page signs it in next, so it takes none of the keys its
   * source keeps in its environment, under a variable its key's ways name or one named as a credential (`copyLeaves`;
   * the second reads of x81f and x89: a copy started signed in as its source). An agent turned off takes none — Connect turns it on
   * first —, and no account takes the name another of its agent's has, its source's included, nor Default. Every check
   * is made on the configuration as it stands after the ways are read, so a rename or a removal meanwhile counts.
   * @param {{ from: string, name: string, workers?: boolean }} o
   * @returns {Promise<any>}  the new upstream
   */
  async function add({ from, name, workers = false }) {
    const first = upstreamOf(String(from || ""));
    if (!first) throw failure(404, "no such coding agent");
    mustRun(first);
    const ways = await waysOf(first, false);
    const base = upstreamOf(String(from || ""));
    if (!base) throw failure(404, "no such coding agent");
    mustRun(base);
    const why = oneAccount(base);
    if (why) throw failure(400, why);
    if (base.enabled === false && !accountIsOff(base)) throw Object.assign(failure(409, `${agentName(base)} is off: Connect turns it on, then add an account`), { off: true });
    if (workers) {
      if (!bridgeOf(base).workerHistory || accountStyle(base) !== "folder" || base.acp?.account || base.enabled === false)
        throw failure(400, "Choose an active Default Codex account to set up private workers.");
      const all = config.get().upstreams;
      const linked = all.filter((/** @type {any} */ u) => isAgentUpstream(u) && agentKey(u) === agentKey(base) && u.acp?.workerFor === base.id);
      if (linked.length > 1) throw failure(409, "Check the duplicate worker profiles in Coding agents.");
      const [existing] = linked;
      if (existing) {
        if (existing.enabled === false) throw failure(409, "The private worker profile is off. Turn it on in Coding agents first.");
        if (!existing.acp.account || existing.acp.shareWorkerHistory || await bridgeOf(existing).workerHistory?.(existing) !== "separate" || !isDeepStrictEqual(config.get().upstreams, all))
          throw failure(409, "Check the separate Codex worker profile in Coding agents.");
        if (base.acp?.shareWorkerHistory) setWorkerHistory(base.id, false);
        return existing;
      }
      // A label, a renamed account's id or an old folder alone never designates a worker login.
      for (let n = 1; ; n++) {
        name = n === 1 ? "Workers" : `Workers ${n}`;
        const id = accountId(base, slugOf(name));
        if (!all.some((/** @type {any} */ u) => u.id === id || (isAgentUpstream(u) && agentKey(u) === agentKey(base) && u.acp?.account?.toLowerCase() === name.toLowerCase())) && !existsSync(join(root, id))) break;
      }
    }
    const label = labelOf(base, name);
    const slug = slugOf(label);
    if (!slug) throw failure(400, "name the account with a letter or a number in it");
    const style = accountStyle(base);
    const id = accountId(base, slug);
    const keys = copyLeaves(base, ways);
    const cfg = config.get();
    if ((cfg.upstreams || []).some((/** @type {any} */ u) => u.id === id))
      throw failure(409, `there is already an upstream with the id ${id}: name the account another way`);
    const home = style === "folder" ? join(root, id) : "";
    const next = structuredClone(cfg);
    const copy = structuredClone(base);
    copy.id = id;
    copy.name = `${agentName(base)} · ${label}`;
    copy.enabled = true;
    if (style === "key") copy.apiKey = "";
    copy.acp = { ...(copy.acp || {}), account: label };
    if (keys.length && copy.acp.env) {
      copy.acp.env = { ...copy.acp.env };
      for (const k of keys) delete copy.acp.env[k];
    }
    // Made from an account turned off (the Default set aside): the new one is on, with no mark of being turned off.
    delete copy.acp.accountOff;
    delete copy.acp.shareWorkerHistory;
    delete copy.acp.workerFor;
    if (workers) {
      copy.acp.workerFor = base.id;
      const source = next.upstreams.find((/** @type {any} */ u) => u.id === base.id);
      if (source.acp) delete source.acp.shareWorkerHistory;
    }
    delete copy.acp.turnedOff;
    if (home) copy.acp.home = home;
    next.upstreams.push(copy);
    // The agent's own route is the pattern: its rules and format, under the account's names. Not one kept off the list
    // for another agent's old names (`listed: false`: Cursor's CLI's `cursor/*`, Grok Build / Cursor's since 12-10).
    const own = (next.routes || []).find((/** @type {any} */ rt) => rt.upstream === base.id && rt.enabled !== false && rt.listed !== false);
    const route = { fallbacks: [], discoverPrefixes: [], rules: {}, format: "auto", upstreamModel: "{1}", ...structuredClone(own || {}), match: `${id}/*`, upstream: id, enabled: true, listed: true };
    const moved = placeAgentRoute((next.routes ||= []), id, id, route);
    if (workers) {
      mkdirSync(root, { recursive: true });
      mkdirSync(home);
    } else if (home) mkdirSync(home, { recursive: true });
    try {
      changeConfig(config, next);
    } catch (error) {
      if (workers && !upstreamOf(id)) {
        try { removeEmptyDirSync(home); } catch { /* Keep anything written meanwhile. */ }
      }
      throw error;
    }
    if (moved) log("info", `route ${moved.moved} moved above ${moved.above}, which was catching its names`);
    adoptModels(base.id, id);
    log("info", `accounts: ${copy.name} added (${id}${home ? `, its folder ${home}` : ""})`);
    publish(id);
    return copy;
  }

  /**
   * An account's name as typed, checked: 1 to 40 characters, never Default (the agent's own account's), and none another
   * account of its agent has, in any case — so a name picks one account (`account` in Settings and `--account` alike).
   * A rename may keep its own name in another case; an account added beside `u` may not take `u`'s.
   * @param {any} u  the agent's account it is copied from, or the one it renames @param {unknown} name
   * @param {{ renames?: boolean }} [o]
   */
  function labelOf(u, name, { renames = false } = {}) {
    const label = String(name || "").trim().replace(/\s+/g, " ");
    if (!label || label.length > 40) throw failure(400, "name the account: 1 to 40 characters");
    if (label.toLowerCase() === "default") throw failure(409, `Default is ${agentName(u)}'s own account: name this one another way`);
    const taken = (config.get().upstreams || []).find((/** @type {any} */ x) => !(renames && x.id === u.id) && isAgentUpstream(x) && agentKey(x) === agentKey(u) && String(x.acp?.account || "").toLowerCase() === label.toLowerCase());
    if (taken) throw failure(409, `${agentName(u)} already has an account named ${taken.acp.account}`);
    return label;
  }

  /** @param {string} id @param {unknown} share */
  function setWorkerHistory(id, share) {
    const u = upstreamOf(id);
    if (!u) throw failure(404, "no such coding agent");
    if (!bridgeOf(u).workerHistory || typeof share !== "boolean") throw failure(400, "shareWorkerHistory must be true or false on an account that supports it");
    const next = structuredClone(config.get());
    const t = next.upstreams.find((/** @type {any} */ x) => x.id === id);
    if (share) t.acp = { ...t.acp, shareWorkerHistory: true };
    else if (t.acp) delete t.acp.shareWorkerHistory;
    changeConfig(config, next);
    publish(id);
  }

  /** An added account renamed: its name changes, its id and its route stay. @param {string} id @param {string} name */
  function rename(id, name) {
    const u = upstreamOf(id);
    if (!u) throw failure(404, "no such coding agent");
    if (!u.acp?.account) throw failure(400, `${agentTitle(u)} is the agent's Default account: it keeps its name`);
    const label = labelOf(u, name, { renames: true });
    const next = structuredClone(config.get());
    const t = next.upstreams.find((/** @type {any} */ x) => x.id === id);
    t.name = `${agentName(u)} · ${label}`;
    t.acp.account = label;
    changeConfig(config, next);
    publish(id);
    return t;
  }

  /**
   * An account turned off, or on again (the owner's of 11-05): off, Filament runs nothing on it and its models leave the
   * picker — its upstream off, kept as turned off by itself (`acp.accountOff`), so detection never turns it on — while
   * its sign-in stays, so on again needs none; its sign-in under way stops, its processes are let go of. The agent's
   * other accounts are as they were. Never under a running turn.
   * @param {string} id @param {boolean} off
   */
  async function setOff(id, off) {
    const u = upstreamOf(id);
    if (!u) throw failure(404, "no such coding agent");
    const bridge = bridgeOf(u);
    const busy = () => failure(409, `a turn is running on ${agentTitle(u)}: turn it off once the turn ends`);
    if (off && bridge.running(id)) throw busy();
    if (off) await cancelSignIn(id);
    // A turn that started while the sign-in stopped is never cut short.
    if (off && bridge.running(id)) throw busy();
    const next = structuredClone(config.get());
    const t = next.upstreams.find((/** @type {any} */ x) => x.id === id);
    // On again: an account turned off by itself; one off with its agent comes on with the agent, as Connect turns it on.
    if (!off && !accountIsOff(t)) {
      if (t.enabled === false) throw failure(409, `${agentTitle(u)} is off with its agent: Connect turns them on`);
      return;
    }
    t.enabled = !off;
    if (off) t.acp = { ...(t.acp || {}), accountOff: true };
    else if (t.acp) {
      delete t.acp.accountOff;
      delete t.acp.turnedOff;
    }
    changeConfig(config, next);
    if (off) bridge.letGo?.(id);
    log("info", `accounts: ${agentTitle(u)} turned ${off ? "off" : "on"}`);
    publish(id);
  }

  /**
   * An added account removed: its upstream and its routes (and the fallbacks that name it), its processes, its kept
   * account and profile (their stores let go of an upstream no longer configured), and its folder where Filament made
   * it — its login on this computer goes with it. Never under a running turn.
   * @param {string} id
   * @returns {Promise<{ folder: string | null, kept: string | null }>}  the folder deleted, or one kept and why
   */
  async function remove(id) {
    const u = upstreamOf(id);
    if (!u) throw failure(404, "no such coding agent");
    if (!u.acp?.account) throw failure(400, `${agentTitle(u)} is the agent's Default account: turn the agent off instead`);
    const bridge = bridgeOf(u);
    if (bridge.running(id)) throw failure(409, `a turn is running on ${agentTitle(u)}: remove it once the turn ends`);
    await cancelSignIn(id);
    changeConfig(config, withoutUpstreams(config.get(), new Set([id])));
    bridge.letGo?.(id);
    ended.delete(id);
    const home = homeOf(u);
    let folder = null;
    let kept = null;
    if (home && madeHere(home)) {
      // Its agent's process lets go of the folder's files as it ends: Windows refuses to delete them until then.
      try {
        await removeTree(home, { tries: 10, delayMs: 300 });
        folder = home;
      } catch (/** @type {any} */ e) {
        kept = `its folder ${home} could not be deleted (${String(e?.message || e).slice(0, 160)}): delete it yourself`;
      }
    } else if (home) kept = `its folder ${home} is not one Filament made, so it stays`;
    log("info", `accounts: ${agentTitle(u)} removed${folder ? `, its folder deleted` : ""}${kept ? `; ${kept}` : ""}`);
    publish(id);
    return { folder, kept };
  }

  /**
   * An account signed in, the agent's own way (HarnessV3-ACP AC3-7). Where its bridge names several ways and none
   * was chosen, nothing starts: the ways come back to choose from — and so they do for a key's way with no key, whose
   * field the page shows. One sign-in an account at a time, from the moment its agent is asked for it (`underWay`):
   * asked again, the one under way comes back, said as that (`already`). An agent that names no way at all is refused
   * with its own program to run in a terminal, by its full path where Filament installed it in a folder of its own (the
   * review of 11-10: on no PATH, "its own CLI" named nothing that could be run).
   * @param {string} id @param {{ way?: string, key?: string, from?: string }} [o]  `key`: the key a key's way signs in
   *   with; `from`: the upstream whose key Filament keeps it takes instead (`heldKeys`)
   * @returns {Promise<{ choose: Way[] } | { signIn: SignIn, already?: true } | { line: string }>}  `line`: no terminal
   *   can run here — the line to run in one, then Check now; `already`: the sign-in was under way before this was asked
   */
  async function signIn(id, { way = "", key = "", from = "" } = {}) {
    const u = upstreamOf(id);
    if (!u || u.enabled === false) throw failure(404, "no such coding agent");
    mustRun(u);
    const pasted = String(key || "").trim();
    const held = String(from || "").trim();
    if (pasted && held) throw failure(400, "paste a key, or name the provider whose key Filament keeps: one of the two");
    const open = underWay(u, pasted || held);
    if (open) return open;
    const ways = await waysOf(u, true);
    // Asked twice at once, the first one's sign-in is the answer.
    const meanwhile = underWay(u, pasted || held);
    if (meanwhile) return meanwhile;
    if (!ways.length) {
      const own = String(u.acp?.command || "").trim();
      throw failure(
        400,
        own
          ? `${agentTitle(u)} names no way to sign in here: run its own program in a terminal, \`${commandLine([own], homeVars(u), platform)}\`, and sign in there, then Check now`
          : `${agentTitle(u)} names no way to sign in: sign in with its own CLI, then Check now`,
      );
    }
    const chosen = ways.find((w) => w.id === way) || (ways.length === 1 ? ways[0] : null);
    if (!chosen || (chosen.kind === "key" && !pasted && !held)) return { choose: ways.map(offered) };
    if (chosen.kind === "key" && held) {
      const kept = heldKeys(chosen).find((k) => k.upstream === held);
      if (!kept) throw failure(400, `Filament keeps no key of ${held} that ${agentTitle(u)}'s ${chosen.name} takes: paste one`);
      return inEnvironment(u, chosen, kept.key, kept);
    }
    if (chosen.kind === "key") {
      if (pasted.length > KEY_MAX || /\s/.test(pasted)) throw failure(400, "paste the key alone: one line, with no spaces in it");
      return chosen.variable ? inEnvironment(u, chosen, pasted) : begin(id, inBrowser(u, chosen, pasted));
    }
    return chosen.kind === "terminal" ? inTerminal(u, chosen) : begin(id, inBrowser(u, chosen));
  }

  /**
   * The sign-in an account has under way, or being started, as the answer to one asked for meanwhile (the re-read of
   * 11-11: two asked for at once both started, the second in the first one's place, the first one's 15 minutes left
   * running). A key brought to it is refused in words: it would be dropped unsaid, or kept over the one being checked.
   * @param {any} u @param {string} key
   * @returns {{ signIn: SignIn, already: true } | Promise<{ signIn: SignIn, already: true } | { line: string }> | null}
   */
  function underWay(u, key) {
    const open = pending.get(u.id);
    const start = starting.get(u.id);
    if (!open && !start) return null;
    if (key) throw failure(409, `${agentTitle(u)} is signing in already: let that sign-in end, or cancel it, then sign in with the key again`);
    if (open) return { signIn: view(open), already: true };
    return /** @type {NonNullable<typeof start>} */ (start).then((r) => ("signIn" in r ? { ...r, already: /** @type {const} */ (true) } : r));
  }

  /**
   * A sign-in whose agent is being asked for it, kept as the account's until it stands or is refused: one asked for
   * meanwhile waits for it (`underWay`), and so does a stop (`cancelSignIn`).
   * @template {Promise<{ signIn: SignIn } | { line: string }>} T
   * @param {string} id @param {T} start @returns {T}
   */
  function begin(id, start) {
    starting.set(id, start);
    const over = () => {
      if (starting.get(id) === start) starting.delete(id);
    };
    start.then(over, over);
    return start;
  }

  /**
   * A variable of the account's environment given a value, sealed as a card's variables are, or (`undefined`) taken out.
   * @param {string} id @param {string} variable @param {string | undefined} value
   * @returns {boolean}  false where the account is gone
   */
  function keepVar(id, variable, value) {
    const next = structuredClone(config.get());
    const t = (next.upstreams || []).find((/** @type {any} */ x) => x.id === id);
    if (!t) return false;
    const env = { ...(t.acp?.env || {}) };
    if (value === undefined) delete env[variable];
    else env[variable] = value;
    t.acp = { ...(t.acp || {}), env };
    changeConfig(config, next);
    return true;
  }
  /**
   * The variables an account keeps a pasted key under now: those its key's ways name, where its environment holds one.
   * @param {any} u @param {SignInWay[]} ways @returns {string[]}
   */
  const keyVars = (u, ways) => [...new Set(ways.flatMap((w) => (w.kind === "key" && w.variable && u.acp?.env?.[w.variable] ? [w.variable] : [])))];
  /**
   * The variables an added account leaves behind of its source's: its pasted keys (`keyVars`) and every one whose name
   * ends in a credential's word (`CREDENTIAL_NAME`: `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`,
   * `GOOGLE_APPLICATION_CREDENTIALS`), a key set by hand under a name no way reports among them. Settings that only
   * hold such a word (`MAX_THINKING_TOKENS`, `GIT_AUTHOR_NAME`, `SSH_AUTH_SOCK`) go with the copy.
   * @param {any} u @param {SignInWay[]} ways @returns {string[]}
   */
  const copyLeaves = (u, ways) => [...new Set([...keyVars(u, ways), ...Object.keys(u.acp?.env && typeof u.acp.env === "object" ? u.acp.env : {}).filter((k) => CREDENTIAL_NAME.test(k))])];

  /**
   * A key the agent reads from a variable (an ACP agent's `env_var`, the review of 11-10): kept in the account's
   * environment under it, sealed as a card's variables are, in place of any it held; then its processes are let go of —
   * the next one starts with it — and the account is checked afresh, as after a terminal's sign-in. Nothing waits on a
   * page: the sign-in is the check, under way until it ends. A check that fails, and a stop meanwhile, put back what
   * the variable held — the key before it, or none (the re-read of 11-11: a key its agent called nobody's stayed, in
   * place of the one that worked). A key Filament keeps for one of its providers (`heldKeys`) goes the same way.
   * @param {any} u @param {SignInWay & { kind: "key" }} w @param {string} key @param {HeldKey} [from]  the provider's
   *   key it is, where it is one Filament keeps
   */
  function inEnvironment(u, w, key, from) {
    const variable = String(w.variable);
    const held = upstreamOf(u.id)?.acp?.env?.[variable];
    const had = typeof held === "string" ? held : undefined;
    keepVar(u.id, variable, key);
    /** @type {SignIn} */
    const s = { kind: "key", way: w.id, name: from ? `${w.name}: ${from.upstream}'s key` : w.name, at: Date.now() };
    const mine = {
      ...s,
      // The variable holds again what it held, and the process started with the key goes.
      stop: async () => {
        if (keepVar(u.id, variable, had)) bridgeOf(u).letGo?.(u.id);
      },
    };
    pending.set(u.id, mine);
    ended.delete(u.id);
    log("info", `accounts: ${agentTitle(u)} signs in with ${w.name}: ${from ? `the key Filament keeps for ${from.upstream} (${from.name})` : "its key"} kept, sealed, as ${variable}`);
    void settled(u.id, { outside: true, pasted: mine, had: had !== undefined }).catch(async (e) => {
      if (pending.get(u.id) === mine) {
        pending.delete(u.id);
        await mine.stop().catch(() => {});
      }
      end(u.id, "failed", `the sign-in's end could not be read (${String(e?.message || e).slice(0, 160)})`);
    });
    publish(u.id);
    return { signIn: s };
  }

  /**
   * A sign-in program run in a terminal, in the account's folder: when it ends well, the account's agent processes are
   * let go of — the next turn starts in the new login — and the account is checked afresh; its terminal closed (the
   * Terminal pane's ×) stops it as Cancel does.
   * @param {any} u @param {SignInWay & { kind: "terminal" }} w
   */
  function inTerminal(u, w) {
    const { env } = agentEnv(w.env, u.acp?.envRemove);
    /** @type {{ file: string, args: string[] }} */
    let spec;
    try {
      spec = resolveAgentCommand(w.command, w.args, env);
    } catch (/** @type {any} */ e) {
      throw failure(400, e.message);
    }
    const home = homeOf(u);
    if (home) mkdirSync(home, { recursive: true });
    const line = commandLine([w.command, ...w.args], homeVars(u), platform);
    let tid = "";
    try {
      tid = terminal.create({
        cwd: home || homedir(),
        cols: 100,
        rows: 26,
        title: `Sign in · ${agentTitle(u)}`,
        program: { file: spec.file, args: spec.args, env },
        onExit: (/** @type {number | null} */ code, /** @type {boolean} */ closed) =>
          void terminalEnded(u.id, tid, code, closed).catch((e) => end(u.id, "failed", `the sign-in's end could not be read (${String(e?.message || e).slice(0, 160)})`)),
      }).id;
    } catch (/** @type {any} */ e) {
      log("warn", `accounts: no terminal for ${agentTitle(u)}'s sign-in (${String(e?.message || e).slice(0, 160)}); the line to run instead`);
      return { line };
    }
    /** @type {SignIn} */
    const s = { kind: "terminal", way: w.id, name: w.name, terminal: tid, line, at: Date.now() };
    pending.set(u.id, {
      ...s,
      stop: async () => {
        try {
          terminal.kill(tid);
        } catch {}
      },
    });
    ended.delete(u.id);
    log("info", `accounts: ${agentTitle(u)} signs in through ${w.name} in terminal ${tid}`);
    publish(u.id);
    return { signIn: s };
  }

  /** @param {string} id @param {string} tid @param {number | null} code @param {boolean} closed */
  async function terminalEnded(id, tid, code, closed) {
    const p = pending.get(id);
    if (!p || p.kind !== "terminal" || p.terminal !== tid) return;
    pending.delete(id);
    if (closed) return end(id, "cancelled", null);
    if (code !== 0) return end(id, "failed", code == null ? "the sign-in stopped" : `the sign-in ended with code ${code}`);
    await settled(id, { outside: true });
  }

  /** Whether an upstream's agent keeps who it runs as to itself: its sign-in is read and learnt here. @param {any} u */
  const quiet = (u) => saysWho(u) !== true;

  /**
   * An agent's sign-in read without a turn, where its agent keeps who it runs as to itself: its CLI's word or its
   * files', into the accounts store — someone, as whom where they say, or nobody. A reading that can't tell leaves the
   * account as it stands. One asked for at the person's word (`asked`: Check now, a sign-in's or a sign-out's end) also
   * lets go of a "nobody" that only a turn's refusal said, which nothing here can confirm — nothing is known of it then
   * (the store's `unknown`), and the next turn says it again where it holds; one that isn't says no "nobody" over a
   * turn the agent served since its last refusal, which a CLI may not know of (a login it doesn't see). A reading
   * serves a minute, and one under way serves whoever asks meanwhile; one asked for at the person's word or after a
   * served turn (`force`) is read afresh, and only the newest reading speaks.
   * @param {any} u @param {{ force?: boolean, asked?: boolean }} [o]
   * @returns {Promise<SignInReading>}
   */
  function readSignIn(u, { force = false, asked = false } = {}) {
    const shape = JSON.stringify([u.type, u.acp?.command || "", u.acp?.env || {}, u.acp?.home || ""]);
    const was = readings.get(u.id);
    if (was && !force && was.shape === shape && Date.now() - was.at < SIGN_IN_READ_MS) return was.reading;
    const seq = ++readSeq;
    const reading = Promise.resolve()
      .then(() => signInOf(u))
      .catch(() => CANNOT_TELL)
      .then((r) => {
        if (readings.get(u.id)?.seq === seq) keepReading(u.id, r, asked);
        return r;
      });
    readings.set(u.id, { at: Date.now(), shape, seq, reading });
    return reading;
  }
  /** What a reading said, into the store, while its upstream is configured. @param {string} id @param {SignInReading} r @param {boolean} asked */
  function keepReading(id, r, asked) {
    if (!upstreamOf(id)) return;
    if (r.signedIn === false) {
      if (!asked && served.has(id)) return;
      accounts.report(id, { source: FROM_STATUS, identity: r.identity || notSignedIn() });
    } else if (r.signedIn === true && r.identity) accounts.report(id, { source: FROM_STATUS, identity: r.identity });
    else if (r.signedIn === true) accounts.signedIn(id, FROM_STATUS);
    else if (asked && accounts.view(id)?.identitySource === FROM_TURN) accounts.unknown(id);
  }

  /**
   * Every enabled agent's sign-in that its agent keeps to itself, read where its reading is a minute old: at start, and
   * as a page reads the accounts. Nobody waits for it: what it finds reaches the pages as the store's change.
   */
  function refresh() {
    const cfg = config.get();
    for (const u of cfg.upstreams || []) if (isAgentUpstream(u) && u.enabled !== false && !cursorSdkHeld(cfg, u) && quiet(u)) void readSignIn(u);
  }

  /**
   * The account asked afresh by its agent (`checkAccount`), its sign-in read first where its agent keeps who it runs as
   * to itself (its CLI's or its files' word): what the check reads of a plan whose report names no login (Grok Build's
   * `grok usage`) lands on whoever is signed in now. Read after it, a login changed since the last reading would take
   * that plan away with the login before (the review of 12-10). → that reading (null where the agent says who it runs as
   * itself), and the check's answer, or why it failed.
   * @param {any} u
   * @returns {Promise<{ reading: SignInReading | null, checked: import("../core/ports.js").AccountCheck | void, unasked: any }>}
   */
  async function askAfresh(u) {
    const reading = quiet(u) ? await readSignIn(u, { force: true, asked: true }) : null;
    try {
      return { reading, checked: await bridgeOf(u).checkAccount(u), unasked: null };
    } catch (/** @type {any} */ e) {
      return { reading, checked: undefined, unasked: e };
    }
  }

  /**
   * Check now: the account asked afresh (`askAfresh`: for an agent that keeps who it runs as to itself, its sign-in read
   * first); then, for every agent, the account's models asked for again, nobody waiting on them (the owner's of 11-10: a
   * model released since the list was last asked — Fable 5.2 — showed nowhere until the agent's own Refresh; the
   * account's ↻ is where people look for it). → what the check came to, as `askAfresh` says it.
   * @param {any} u
   */
  async function check(u) {
    if (cursorSdkHeld(config.get(), u)) return { reading: null, checked: undefined, unasked: null };
    const asked = await askAfresh(u);
    void askModels(u.id).catch((/** @type {any} */ e) => log("warn", `accounts: ${agentTitle(u)}'s models could not be asked for (${String(e?.message || e).slice(0, 160)})`));
    return asked;
  }

  /**
   * What a turn, or a session opened for its models (the bridges' `onSignIn`), showed of its agent's sign-in, where the
   * agent keeps who it runs as to itself: one it refused asking for a sign-in (failures.js `saysSignedOut`) says nobody
   * is signed in there; one it served says someone is — over its CLI's or its files' "nobody" until one is refused
   * again, as whom then read afresh; and, where nothing is kept of it, wherever its agent names a way to sign in: one
   * that names none has no sign-in to speak of. An agent's own word, where it says it, is never overruled by a turn.
   * @param {string} id @param {boolean} ok  served, or refused @param {string} [said]  the refusal's words
   */
  function turnSaid(id, ok, said = "") {
    const u = upstreamOf(id);
    if (!u || !quiet(u)) return;
    if (!ok) {
      served.delete(id);
      return accounts.report(id, { source: FROM_TURN, identity: notSignedIn(said.replace(/\s+/g, " ").trim().slice(0, 200) || null) });
    }
    served.add(id);
    const kept = accounts.view(id);
    if (kept?.signedOut) {
      accounts.signedIn(id, FROM_TURN);
      return void readSignIn(u, { force: true });
    }
    if (kept?.identity || kept?.identitySource) return;
    void waysOf(u, false).then(
      (ways) => {
        // Refused since, or its upstream removed: the newer word stands.
        if (ways.length && served.has(id) && upstreamOf(id)) accounts.signedIn(id, FROM_TURN);
      },
      () => {},
    );
  }

  /**
   * After a sign-in ended well, the account checked afresh: signed in only where the agent now says someone is — or,
   * where it keeps who it runs as to itself, where its CLI or its files do, even where the agent could not be asked;
   * where they can't tell, the sign-in's good end is the word. One made outside the agent's processes (a program in a
   * terminal) lets go of them first, as they hold the old login.
   * A key kept under a variable (`pasted`: its sign-in, under way until here) has no good end to be the word: where
   * nothing said who the account runs as since the key was kept — its agent says nothing of it, or said nothing in time,
   * and neither its CLI nor its files can tell — nothing checked the key, and its end says only that it is kept
   * (`key-kept`; the re-read of 11-11: it ended "signed in"), and the account is kept as neither someone's nor
   * nobody's: whoever a key it took the place of signed in is not said of this one, nor their plan (the store's
   * `unknown`). Its failed end puts back what the variable held (its stop); with a key put back (`had`), who the
   * account runs as is asked again, nobody waiting: what its agent said of the key that went is not left standing.
   * @param {string} id
   * @param {{ outside?: boolean, pasted?: (SignIn & { stop: () => Promise<void> }) | null, had?: boolean }} [o]
   */
  async function settled(id, { outside = false, pasted = null, had = false } = {}) {
    const u = upstreamOf(id);
    if (!u) return;
    if (outside) bridgeOf(u).letGo?.(id);
    const { reading, unasked } = await askAfresh(u);
    if (pasted) {
      // Stopped meanwhile (Cancel, its account turned off or removed): its stop took the key out again.
      if (pending.get(id) !== pasted) return;
      pending.delete(id);
    }
    /** @param {string} why */
    const failed = async (why) => {
      await pasted?.stop();
      end(id, "failed", why);
      if (pasted && had) void askWho(id);
    };
    if (unasked && reading?.signedIn !== true)
      return failed(`the sign-in ended, but ${agentTitle(u)} could not be asked who it runs as (${String(unasked?.message || unasked).slice(0, 160)})`);
    const untried = !!pasted && (reading ? reading.signedIn == null : !(Number(accounts.view(id)?.identityAt) >= pasted.at));
    // Nothing is known of who the key signs in: what is kept from before it — a "nobody", or whoever the key in its
    // place signed in, with their plan — is let go of.
    if (untried) accounts.unknown(id, { whoever: true });
    else if (reading && reading.signedIn == null) accounts.signedIn(id, FROM_SIGN_IN);
    const kind = accounts.view(id)?.identity?.kind || null;
    if (kind === "none") return failed(`the sign-in ended, but ${agentTitle(u)} says nobody is signed in`);
    log("info", untried ? `accounts: ${agentTitle(u)}'s key is kept, and nothing here could check it: its next turn tries it` : `accounts: ${agentTitle(u)} signed in`);
    end(id, untried ? "key-kept" : "signed-in", null);
    // Who it runs as now picks its models (a plan of its own; Cursor's SDK route lists none before its key): asked for
    // at once, so the picker lists them (HarnessV3-ACP AC3-8).
    void askModels(id).catch((/** @type {any} */ e) => log("warn", `accounts: ${agentTitle(u)}'s models could not be asked for (${String(e?.message || e).slice(0, 160)})`));
  }

  /**
   * Who an account runs as, asked again with nobody waiting: its agent and, where it keeps that to itself, its CLI or
   * its files.
   * @param {string} id
   */
  async function askWho(id) {
    const u = upstreamOf(id);
    if (!u) return;
    await askAfresh(u);
  }

  /**
   * A sign-in on the agent's page in the browser (Codex's app-server: ChatGPT's page, or its code for another
   * computer's browser; Cursor's SDK, whose key is then kept as the upstream's; an ACP agent's own, which it opens
   * itself: no address), or with a key the agent takes (`key`: Codex's OpenAI API key, which Codex keeps), which no
   * word of the agent's carries back. A page that can't open names a program to run in a terminal instead (Codex's
   * `codex login`, where its app-server can't start).
   * @param {any} u @param {SignInWay} w @param {string} [key]
   */
  async function inBrowser(u, w, key = "") {
    const bridge = bridgeOf(u);
    const ac = new AbortController();
    /** @type {any} */
    let r;
    try {
      if (!bridge.signIn) throw failure(400, `${agentTitle(u)} has no sign-in of its own`);
      r = await bridge.signIn(u, { way: w.id, name: `Filament · ${u.acp?.account || agentTitle(u)}`, signal: ac.signal, ...(key ? { key } : {}) });
    } catch (/** @type {any} */ e) {
      if (e?.instead) return inTerminal(u, e.instead);
      throw e?.status ? e : failure(502, unsaid(String(e?.message || e), key));
    }
    /** @type {SignIn} */
    const s =
      w.kind === "key"
        ? { kind: "key", way: w.id, name: w.name, at: Date.now() }
        : { kind: "browser", way: w.id, name: w.name, url: r.url || null, code: r.code || null, line: signInLine(u, platform), at: Date.now() };
    const mine = {
      ...s,
      stop: async () => {
        clearTimeout(timer);
        ac.abort();
        await bridge.cancelSignIn?.(u).catch(() => false);
      },
    };
    // Its own 15 minutes: they end this sign-in, never one that waits in its place by then.
    const timer = setTimeout(() => {
      if (pending.get(u.id) === mine) void cancelSignIn(u.id, "nobody finished the sign-in within 15 minutes");
    }, BROWSER_WAIT_MS);
    timer.unref?.();
    pending.set(u.id, mine);
    ended.delete(u.id);
    r.done.then(async (/** @type {{ ok: boolean, error: string | null, key?: string }} */ out) => {
      if (pending.get(u.id) !== mine) return; // stopped meanwhile
      pending.delete(u.id);
      clearTimeout(timer);
      if (!out.ok) return end(u.id, out.error ? "failed" : "cancelled", out.error ? unsaid(out.error, key) : null);
      if (out.key && !keepKey(u.id, out.key)) return end(u.id, "failed", "the account was removed before its key came back");
      await settled(u.id);
    }).catch((/** @type {any} */ e) => end(u.id, "failed", `the sign-in's end could not be kept (${unsaid(String(e?.message || e), key).slice(0, 160)})`));
    log("info", `accounts: ${agentTitle(u)} signs in ${w.kind === "key" ? `with ${w.name}` : `through ${w.name} in the browser`}`);
    publish(u.id);
    return { signIn: s };
  }

  /** The key a sign-in made, kept as the upstream's (sealed with the configuration's other keys). @param {string} id @param {string} key */
  function keepKey(id, key) {
    const next = structuredClone(config.get());
    const t = (next.upstreams || []).find((/** @type {any} */ x) => x.id === id);
    if (!t) return false;
    t.apiKey = key;
    changeConfig(config, next);
    return true;
  }

  /**
   * The sign-in under way stopped: at the person's word, or by itself (`why`) after waiting too long. One whose agent
   * is still asked for it is stopped once it stands.
   * @param {string} id @param {string | null} [why]
   */
  async function cancelSignIn(id, why = null) {
    await starting.get(id)?.catch(() => {});
    const p = pending.get(id);
    if (!p) return false;
    pending.delete(id);
    await p.stop();
    end(id, why ? "failed" : "cancelled", why);
    return true;
  }

  /**
   * An account signed out its agent's own way: Claude's adapter clears its login in the account's folder (ACP
   * `logout`), Codex its own (`account/logout`); Cursor's key is forgotten — it stays valid at Cursor until it expires
   * or is revoked in Cursor's dashboard. A key pasted for it, which Filament keeps under a variable of the account's
   * environment, is forgotten too — the variable taken out, the processes that hold it let go of — whether or not its
   * agent has a sign-out of its own (the re-read of 11-11: one with none was refused, its key kept for good). Then the
   * account is checked afresh: the agent says who it runs as now — or, where it keeps who it runs as to itself, its CLI
   * or its files do; where they can't tell, the sign-out's good end is the word that nobody is signed in. Never under a
   * running turn.
   * @param {string} id
   */
  async function signOut(id) {
    const u = upstreamOf(id);
    if (!u) throw failure(404, "no such coding agent");
    mustRun(u);
    const bridge = bridgeOf(u);
    if (bridge.running(id)) throw failure(409, `a turn is running on ${agentTitle(u)}: sign out once the turn ends`);
    const ways = await waysOf(u, false);
    // A key kept here is Filament's to forget, with or without a sign-out of the agent's own.
    const keeps = keyVars(u, ways).length > 0;
    if (!bridge.signOut && !keeps) throw failure(400, `${agentTitle(u)} has no sign-out of its own: sign out with its own CLI`);
    await cancelSignIn(id);
    // The account as it stands now: a key's sign-in stopped just above put back what its variable held.
    const now = upstreamOf(id) || u;
    /** @type {any} */
    let out;
    try {
      out = await bridge.signOut?.(now);
    } catch (/** @type {any} */ e) {
      if (!keeps || e?.code !== "NO_SIGN_OUT") throw failure(e?.code === "NO_SIGN_OUT" ? 400 : 502, String(e?.message || e));
    }
    if (out?.forgetKey) keepKey(id, "");
    const vars = keyVars(now, ways);
    for (const variable of vars) keepVar(id, variable, undefined);
    if (vars.length) bridge.letGo?.(id);
    log("info", `accounts: ${agentTitle(u)} signed out${vars.length ? `, its key under ${vars.join(", ")} forgotten` : ""}`);
    // Asked, and read, as the account is left: without the key that went.
    const left = upstreamOf(id) || now;
    const { reading, unasked } = await askAfresh(left);
    if (unasked) log("warn", `accounts: ${agentTitle(u)} could not be asked who it runs as after its sign-out (${String(unasked?.message || unasked).slice(0, 160)})`);
    if (reading && reading.signedIn == null) accounts.report(id, { source: FROM_SIGN_OUT, identity: notSignedIn() });
    end(id, "signed-out", null);
  }

  /** A sign-in as the page reads it: everything but its stop. @param {SignIn & { stop?: any }} p @returns {SignIn} */
  function view(p) {
    const { stop: _stop, ...s } = p;
    return /** @type {SignIn} */ (s);
  }

  /**
   * What the page shows of an account's signing in: whether its agent says who it runs as (null: not known before it
   * first starts), its agent's name, its own ("Default" or the one given), whether it is an added one (renamed and
   * removed here) and its folder, how its agent keeps more than one account or why it keeps one, the ways it signs in
   * (as known without starting its agent), whether its agent signs out, whether Filament keeps a pasted key for it —
   * which Sign out forgets, whether or not its agent signs out —, the sign-in under way and how the last one ended.
   * @param {any} u
   */
  async function state(u) {
    const p = pending.get(u.id);
    const ways = await waysOf(u, false);
    return {
      says: saysWho(u),
      agentName: agentName(u),
      label: u.acp?.account ? String(u.acp.account) : "Default",
      added: !!u.acp?.account,
      home: homeOf(u) || null,
      workerHistory: await bridgeOf(u).workerHistory?.(u),
      ...(u.acp?.workerFor ? { workerFor: u.acp.workerFor, workerReady: workerReady(u) } : {}),
      style: accountStyle(u),
      oneAccount: oneAccount(u),
      ways: ways.map(offered),
      signsOut: !!bridgeOf(u).signsOut?.(u),
      keyKept: keyVars(u, ways).length > 0,
      signingIn: p ? view(p) : null,
      lastSignIn: ended.get(u.id) || null,
    };
  }

  /** The server's stop: every sign-in under way stops. */
  async function stopAll() {
    for (const id of [...pending.keys()]) {
      const p = pending.get(id);
      pending.delete(id);
      await p?.stop().catch(() => {});
    }
  }

  return { add, rename, remove, setOff, setWorkerHistory, workerReady, signIn, cancelSignIn, signOut, state, stopAll, refresh, check, turnSaid, endOf, keyWays };
}
