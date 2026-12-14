// @ts-check
// The command line's steps that take more than one call (the owner's of 11-05: "connecting API keys, helping noob
// users"): a provider's key added and tried, a coding agent signed in, a page opened — each said in plain words as it
// goes, for `filament keys add`, `filament agents sign-in` and `filament setup` alike.
import { spawn } from "node:child_process";
import { modelGroups } from "../core/agent-limits.js";
import { COMPATIBLE, hostWord } from "../core/providers.js";
import { CliError, EXIT } from "./client.js";
import { askChoice, askLine, askSecret, askYes, readAll } from "./ask.js";

/**
 * What a flow writes and asks with, and the command's Ctrl+C (`signal`).
 * @typedef {{ client: import("./client.js").Client, term: import("./ask.js").Term, out: (s: string) => void, flags: Record<string, string | true>, signal?: AbortSignal }} Ctx
 */

/** A flag's value, where it has one. @param {Record<string, string | true>} flags @param {string} name */
export const flagValue = (flags, name) => (typeof flags[name] === "string" ? String(flags[name]) : "");
/**
 * `--account`'s value, refused when typed with none: read as none given, it would pick the agent's only account (a
 * `--account $UNSET` signing out, signing in or checking the one there is). "" where the flag is not given.
 * @param {Record<string, string | true>} flags
 */
export const accountFlag = (flags) => {
  const v = flagValue(flags, "account");
  if ("account" in flags && !v) throw new CliError("--account takes an account's name or id", EXIT.usage);
  return v;
};

/**
 * Whether a page opened here shows on a screen the person sees: not over SSH (the page would open on the far machine's
 * screen, or nowhere), nor on a Linux with no display (a server). @param {NodeJS.ProcessEnv} [env]
 */
export const screenHere = (env = process.env) =>
  !env.SSH_CONNECTION && !env.SSH_TTY && (process.platform === "win32" || process.platform === "darwin" || !!(env.DISPLAY || env.WAYLAND_DISPLAY));

/**
 * Open a page in the person's browser — or, with `--no-open` or no screen here to open it on, say its address.
 * @param {string} url @param {Record<string, string | true>} [flags] @param {(s: string) => void} [out]
 */
export function openPage(url, flags = {}, out = () => {}) {
  if (flags["no-open"] === true) return false;
  const said = () => out(`Open ${url} in your browser.`);
  if (!screenHere()) {
    said();
    return false;
  }
  // Windows: the URL handler itself, never cmd's `start`, which reads a `&` in the address as its next command (found
  // by the review of 9fc83b83a: a sign-in's page opened cut at its first `&`, the rest run as commands).
  const c = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    // A program missing (no xdg-open on a server) is an 'error' event after the spawn, never a throw: unheard, it ends
    // the command (the remote plan's sv-signin: a Codex sign-in over SSH died as it waited).
    const child = spawn(/** @type {string} */ (c[0]), /** @type {string[]} */ (c[1]), { detached: true, stdio: "ignore" });
    child.on("error", said);
    child.unref();
    return true;
  } catch {
    said();
    return false;
  }
}

/** A wait that the command's Ctrl+C ends (exit 130). @param {number} ms @param {AbortSignal} [signal] */
export const pause = (ms, signal) =>
  new Promise((res, rej) => {
    if (signal?.aborted) return rej(new CliError("Stopped.", EXIT.interrupted));
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      res(undefined);
    }, ms);
    const stop = () => {
      clearTimeout(t);
      rej(new CliError("Stopped.", EXIT.interrupted));
    };
    signal?.addEventListener("abort", stop, { once: true });
  });

/** A word matched against a row's names, as typed: its id, its prefix, or its name. @param {string} word @param {...unknown} names */
export const named = (word, ...names) => names.some((n) => typeof n === "string" && n.toLowerCase() === word.toLowerCase());

// ---- a provider's key ------------------------------------------------------------------------------------------------

/**
 * A provider's key added and tried (POST /api/upstreams, then its test): the provider by its id, prefix or name — or
 * chosen at the terminal —, its plan where it has several, the key typed as stars or piped in (`--key-stdin`),
 * never taken from the command line. An address of one's own (`openai-compatible`, `anthropic-compatible`) comes first,
 * as Add a provider lists it, then the catalogue in the server's order (`addAddress`).
 * → the upstream's id, and whether its key answered (null: not tried).
 * @param {Ctx} ctx @param {string} [word]
 */
export async function addKey(ctx, word = "") {
  const { client, term, out, flags } = ctx;
  /** @type {any[]} */
  const providers = (await client.get("/providers")).providers || [];
  /** @type {any[]} */
  const choices = [...COMPATIBLE.map((c) => ({ ...c, id: c.type, compatible: true })), ...providers];
  let p = word ? choices.find((x) => named(word, x.id, x.prefix, x.name)) : null;
  if (word && !p) throw new CliError(`no provider "${word}". These take a key or an address: ${choices.map((x) => x.id).join(", ")}`, EXIT.usage);
  if (!p) {
    if (!term.tty) throw new CliError(`name the provider: filament keys add <provider>, one of: ${choices.map((x) => x.id).join(", ")}`, EXIT.usage);
    const i = await askChoice(term, "Which provider is your key for?", choices.map((x) => `${x.name}${x.blurb ? `: ${x.blurb}` : ""}`));
    p = choices[i];
  }
  if (p.compatible) return addAddress(ctx, p);
  /** @type {any[]} */
  const plans = p.plans || [];
  let plan = flagValue(flags, "plan") ? plans.find((x) => named(flagValue(flags, "plan"), x.id, x.label)) : plans.length === 1 ? plans[0] : null;
  if (flagValue(flags, "plan") && !plan) throw new CliError(`${p.name} has no plan "${flagValue(flags, "plan")}" — ${plans.map((x) => x.id).join(", ")}`, EXIT.usage);
  if (!plan && plans.length > 1) {
    if (!term.tty) throw new CliError(`${p.name} has plans: give --plan, one of ${plans.map((x) => x.id).join(", ")}`, EXIT.usage);
    plan = plans[await askChoice(term, `Which ${p.name} plan?`, plans.map((x) => `${x.label}${x.billing === "plan" ? " (a subscription plan)" : " (pay per use)"}`))];
  }
  /** @type {Record<string, string>} */
  const fields = {};
  for (const f of p.fields || []) {
    fields[f.id] = flagValue(flags, f.id) || (term.tty ? await askLine(term, `${f.label}${f.hint ? ` (${f.hint})` : ""}:`) : "");
    if (!fields[f.id]) throw new CliError(`${p.name} needs its ${f.label}: give --${f.id} <value>`, EXIT.usage);
  }
  let apiKey = "";
  if (!p.keyless) {
    const keyUrl = plan?.keyUrl || p.keyUrl || "";
    // A terminal's stdin would show the key as it is typed, and wait for an end it never gets: piped in alone.
    if (flags["key-stdin"] === true && term.input.isTTY) throw new CliError(`--key-stdin reads a key piped in (… | filament keys add ${p.id} --key-stdin): at a terminal, leave it out and type the key: it shows as stars`, EXIT.usage);
    if (flags["key-stdin"] === true) apiKey = await readAll(term.input);
    else {
      if (!term.tty) throw new CliError(`a key is typed at a terminal, or piped in: … | filament keys add ${p.id} --key-stdin`, EXIT.needsPerson);
      if (keyUrl) out(`Get a key at ${keyUrl}`);
      apiKey = await askSecret(term, `Paste your ${p.name} key (it shows as stars):`);
    }
    if (!apiKey) throw new CliError("no key given: nothing was added", EXIT.usage);
  }
  return addUpstream(ctx, p.name, flagValue(flags, "prefix") || p.prefix, { provider: p.id, ...(plan ? { plan: plan.id } : {}), ...(Object.keys(fields).length ? { fields } : {}), ...(apiKey ? { apiKey } : {}) });
}

/**
 * An address of one's own added and tried, as Add a provider's OpenAI Compatible and Anthropic Compatible add it: its
 * address from `--address` or asked at the terminal, its key only where one is given (a server on the network often
 * asks none), typed as stars or piped in; its prefix its host's word unless `--prefix` names one.
 * @param {Ctx} ctx @param {{ type: string, name: string, example: string }} kind
 */
async function addAddress(ctx, kind) {
  const { term, flags } = ctx;
  const address = (flagValue(flags, "address") || (term.tty ? await askLine(term, `Its address (${kind.example}, say):`) : "")).trim();
  if (!/^https?:\/\/[^/\s]+/i.test(address)) throw new CliError(`${kind.name} needs its address: give --address <its http:// or https:// address>`, EXIT.usage);
  let apiKey = "";
  if (flags["key-stdin"] === true && term.input.isTTY) throw new CliError(`--key-stdin reads a key piped in (… | filament keys add ${kind.type} --address ${address} --key-stdin): at a terminal, leave it out and type the key: it shows as stars`, EXIT.usage);
  if (flags["key-stdin"] === true) apiKey = await readAll(term.input);
  else if (term.tty) apiKey = (await askSecret(term, "Its key, if it asks for one (Enter for none; it shows as stars):")).trim();
  return addUpstream(ctx, kind.name, flagValue(flags, "prefix") || hostWord(address) || "custom", { type: kind.type, baseUrl: address, ...(apiKey ? { apiKey } : {}) });
}

/**
 * A provider added (POST /api/upstreams) under `prefix` and the `--name` given, then tried unless `--no-test`: a prefix
 * or a name another provider has already is the free one the server offers, taken at a terminal, once each.
 * @param {Ctx} ctx @param {string} what  the provider, in words @param {string} prefix @param {Record<string, any>} body
 */
async function addUpstream(ctx, what, prefix, body) {
  const { client, term, out, flags } = ctx;
  // None given, the server names it: the catalogue's name, made free ("Anthropic 2") where another provider has it.
  let name = flagValue(flags, "name").trim();
  /** @type {any} */
  let made = null;
  for (const offered = new Set(); !made; ) {
    try {
      made = await client.post("/upstreams", { ...body, prefix, ...(name ? { name } : {}) });
    } catch (/** @type {any} */ e) {
      const free = e?.body?.free ? String(e.body.free) : e?.body?.freeName ? String(e.body.freeName) : "";
      const which = e?.body?.free ? "prefix" : "name";
      if (!free || offered.has(which)) throw e;
      offered.add(which);
      const taken = which === "prefix" ? `"${prefix}" is taken` : `another provider is named "${name}"`;
      const flag = `--${which} ${/\s/.test(free) ? `"${free}"` : free}`;
      if (!term.tty || !(await askYes(term, which === "prefix" ? `${taken}. Add it as "${free}"?` : `Another provider is named "${name}". Name it "${free}"?`))) throw new CliError(`${taken}: give ${flag}, or another`, EXIT.usage);
      if (which === "prefix") prefix = free;
      else name = free;
    }
  }
  const id = String(made.upstream?.id || prefix);
  out(`Added ${what} as "${id}": the model picker shows it as "${made.upstream?.name || what}", its models as ${id}/<model>.`);
  const works = flags["no-test"] === true ? null : await tryKey(ctx, id);
  return { id, works };
}

/**
 * Try a provider's key (GET /api/upstreams/:id/test), said in a line. → whether it answered.
 * @param {Ctx} ctx @param {string} id
 */
export async function tryKey({ client, out }, id) {
  /** @type {any} */
  const t = await client.get(`/upstreams/${encodeURIComponent(id)}/test`, { timeoutMs: 60_000 });
  if (t?.ok) {
    out(`✓ ${id} answers${t.ms != null ? ` in ${t.ms} ms` : ""}${Number.isFinite(t.models) ? `: ${t.models} model${t.models === 1 ? "" : "s"}` : ""}.`);
    return true;
  }
  const why = t?.error || `HTTP ${t?.status}${t?.sample ? `: ${String(t.sample).slice(0, 200)}` : ""}`;
  out(`✗ ${id} did not answer: ${why}`);
  return false;
}

// ---- a coding agent ----------------------------------------------------------------------------------------------------

/**
 * A coding agent's accounts (GET /api/agent-accounts rows) as Settings › Coding agents lists them: each sign-in Filament
 * keeps for it, its Default among them. One `off` is the person's choice — Filament does not use it, its sign-in kept.
 * @param {any} entry  its /api/coding-agents entry @param {any[]} rows
 */
export const accountsOf = (entry, rows) => {
  const ups = [entry?.primary, ...(entry?.upstreams || [])].filter(Boolean);
  return rows.filter((r) => ups.includes(r.upstream));
};

/** An account's name among its agent's others: its label (Default, Work…), else its id. @param {any} row */
export const accountLabel = (row) => String(row?.label || row?.upstream || "");

/** An account's name as a command line takes it: quoted where it has a space, so a line said can be run. @param {any} row */
export const accountWord = (row) => (/\s/.test(accountLabel(row)) ? `"${accountLabel(row)}"` : accountLabel(row));

/**
 * The accounts a word names (GET /api/agent-accounts): a coding agent's, by its catalogue id or name — every one, or the
 * one `account` names among them by its label or id —, else the one account whose id, name or label the word is. An
 * agent's id is read as the agent's before an account's: Claude Code's Default account is `claude-code` too (the
 * owner's of 11-05: `status` and `agents` took that one, turned off, for the agent, and said "not signed in" while
 * two accounts of theirs were).
 * `several`: the agent has more than one account, so a command for one names it (`--account`).
 * @param {import("./client.js").Client} client @param {string} word @param {string} [account]
 * @returns {Promise<{ name: string, rows: any[], several: boolean }>}
 */
export async function accountsNamed(client, word, account = "") {
  /** @type {any[]} */
  const rows = (await client.get("/agent-accounts")).agents || [];
  /** @type {any[]} */
  const entries = (await client.get("/coding-agents")).entries || [];
  const entry = entries.find((e) => named(word, e.id, e.name));
  if (entry) {
    const own = accountsOf(entry, rows);
    if (!own.length) throw new CliError(entry.state !== "connected" ? `${entry.name} is ${entry.state}: filament agents connect ${entry.id} first` : `${entry.name} has no account yet: filament agents sign-in ${entry.id}`, EXIT.usage);
    const several = own.length > 1;
    if (!account) return { name: String(entry.name), rows: own, several };
    // An account's id names it before any label does; a label two accounts answer to names neither (the second read of
    // x81f: the first of them was taken, and a removal could take the other one's folder).
    const exact = own.filter((r) => r.upstream === account);
    const hits = exact.length ? exact : own.filter((r) => named(account, r.upstream, r.label, r.name));
    if (hits.length > 1) throw new CliError(`"${account}" names ${hits.length} of ${entry.name}'s accounts: ${hits.map((r) => r.upstream).join(", ")} — give --account one of those ids`, EXIT.usage);
    if (!hits.length) throw new CliError(`${entry.name} has no account "${account}" — its accounts: ${own.map(accountWord).join(", ")}`, EXIT.usage);
    return { name: String(entry.name), rows: hits, several };
  }
  const hits = rows.filter((r) => named(word, r.upstream, r.name, r.label));
  if (hits.length > 1) throw new CliError(`"${word}" names ${hits.length} accounts: ${hits.map((r) => r.upstream).join(", ")} — give one of those`, EXIT.usage);
  if (!hits.length) throw new CliError(`no coding agent "${word}" is connected — filament agents lists them`, EXIT.usage);
  return { name: String(hits[0].name), rows: hits, several: false };
}

/**
 * The one account a sign-in or a sign-out is for: the one the word names, else the agent's only one, else the one
 * chosen at the terminal; with no terminal to ask at, a usage error names them. A sign-in is for an account on: one
 * turned off runs nothing, and Filament signs none in (the person's choice, the owner's of 11-05) — a sign-out is
 * for any, its sign-in kept while off.
 * @param {import("./client.js").Client} client @param {string} word
 * @param {{ account?: string, term?: import("./ask.js").Term | null, signIn?: boolean }} [o]
 */
export async function accountOf(client, word, { account = "", term = null, signIn = false } = {}) {
  const { name, rows, several } = await accountsNamed(client, word, account);
  const pool = signIn ? rows.filter((r) => r.off !== true) : rows;
  if (!pool.length) throw new CliError(`${rows.length === 1 ? (several ? `${name} · ${accountLabel(rows[0])}` : rows[0].name) : `${name}'s accounts`} ${rows.length === 1 ? "is" : "are"} off: Filament does not use ${rows.length === 1 ? "it" : "them"} — Settings › Coding agents turns one on, then sign it in`, EXIT.needsPerson);
  if (pool.length === 1) return pool[0];
  if (term?.tty) return pool[await askChoice(term, `Which of ${name}'s accounts?`, pool.map((r) => `${accountLabel(r)}${signedInWords(r) ? ` — ${signedInWords(r)}` : r.off === true ? " — off" : ""}`))];
  throw new CliError(`${name} has ${pool.length} accounts${signIn ? " on" : ""}: name one with --account ${pool.map(accountWord).join(" | ")}`, EXIT.usage);
}

/**
 * `filament agents account add|rename|on|off|remove` (x81f): a coding agent's accounts as Settings › Coding agents
 * keeps them (POST, PATCH and DELETE /agent-accounts, its on and off) — one added beside the agent's Default, a copy of
 * its Default's program and settings with a folder of its own, signed in next with `agents sign-in --account`. The
 * Default keeps its name and is never removed: turning the agent off is `agents off`. → the lines to say.
 * @param {import("./client.js").Client} client @param {{ words: string[], flags: Record<string, string | true>, term: any }} r
 *   its words after `account`
 * @returns {Promise<string[]>}
 */
export async function runAccount(client, r) {
  const [what = "", word = "", ...words] = r.words;
  const usage = "usage: filament agents account add <id> <name> | account rename <id> --account <name> <new name> | account on|off|remove <id> --account <name> | account workers codex private|share|block --account <name>";
  if (!["add", "rename", "on", "off", "remove", "workers"].includes(what) || !word) throw new CliError(usage, EXIT.usage);
  const account = accountFlag(r.flags);
  const enc = encodeURIComponent;
  if (what === "add") {
    const name = words.join(" ").trim();
    if (!name) throw new CliError(`name the account: filament agents account add ${word} <name>`, EXIT.usage);
    /** @type {any[]} */
    const entries = (await client.get("/coding-agents")).entries || [];
    const entry = entries.find((e) => named(word, e.id, e.name));
    if (!entry) throw new CliError(`no coding agent "${word}" — ${entries.map((e) => e.id).join(", ")}`, EXIT.usage);
    // An agent not connected has no account to copy. One off is the server's to judge: an agent turned off takes none
    // (the copy would turn it partly on), one whose accounts were each turned off takes one beside them.
    if ((entry.state !== "connected" && entry.state !== "off") || !entry.primary) throw new CliError(`${entry.name} is ${entry.state}: filament agents connect ${entry.id} first`, EXIT.usage);
    /** @type {any} */
    const done = await client.post("/agent-accounts", { from: entry.primary, name }).catch((/** @type {any} */ e) => {
      // A refusal of what was typed (an agent turned off, a name taken, Default) is a usage error, never "busy": the
      // agent off is named with the command that turns it on.
      if (e?.status !== 409) throw e;
      if (e.body?.off) throw new CliError(`${entry.name} is off: filament agents connect ${entry.id} first`, EXIT.usage);
      throw new CliError(String(e.body?.error || e.message), EXIT.usage);
    });
    const row = done.agent || {};
    return [`Added ${row.name || `${entry.name} · ${name}`}, not signed in yet: filament agents sign-in ${entry.id} --account ${/\s/.test(name) ? `"${name}"` : name} signs it in.`];
  }
  const row = await accountOf(client, word, { account, term: r.term });
  const called = `${row.name}`;
  if (what === "workers") {
    if (words.length !== 1 || !["private", "share", "block"].includes(words[0]) || row.type !== "codex") throw new CliError(usage, EXIT.usage);
    if (row.workerHistory === "separate") return [`${called} already keeps worker threads in its separate Codex profile.`];
    if (!row.workerHistory) throw new CliError("Update Filament on this machine to choose Codex worker history.", EXIT.usage);
    if (words[0] === "private") {
      const { agent } = await client.post("/agent-accounts", { from: row.upstream, workers: true });
      if (agent?.workerFor !== row.upstream || agent.workerHistory !== "separate")
        throw new CliError("Check the private worker profile in Settings → Coding agents.", EXIT.usage);
      return [agent.workerReady ? `New workers for ${called} use ${agent.name}.` :
        `To finish private setup, sign in with the same account using filament agents sign-in codex --account ${agent.upstream}`];
    }
    const shareWorkerHistory = words[0] === "share";
    await client.patch(`/agent-accounts/${enc(row.upstream)}`, { shareWorkerHistory });
    return [shareWorkerHistory ? `Workers on ${called} can appear in Codex Recents.` : `Shared worker history is blocked on ${called}. Existing threads are unchanged.`];
  }
  if (what === "rename") {
    const name = words.join(" ").trim();
    if (!name) throw new CliError(`give its new name: filament agents account rename ${word} --account ${accountWord(row)} <new name>`, EXIT.usage);
    await client.patch(`/agent-accounts/${enc(row.upstream)}`, { name });
    return [`${called} is named ${name} now.`];
  }
  if (what === "on" || what === "off") {
    if ((row.off === true) === (what === "off")) return [`${called} is ${what} already.`];
    await client.post(`/agent-accounts/${enc(row.upstream)}/${what}`, {});
    return [what === "off" ? `${called} is off: Filament runs nothing on it, and its models leave the pickers. Its sign-in is kept.` : `${called} is on again.`];
  }
  if (r.flags.yes !== true) {
    if (!r.term?.tty) throw new CliError(`removing ${called} asks first: add --yes`, EXIT.needsPerson);
    if (!(await askYes(r.term, `Remove ${called}, its sign-in and the folder Filament made for it?`, { fallback: false }))) return ["Nothing removed."];
  }
  /** @type {any} */
  const gone = await client.del(`/agent-accounts/${enc(row.upstream)}`);
  return [`Removed ${called}${gone?.folder ? `, and its folder ${gone.folder}` : ""}.${gone?.kept ? ` ${gone.kept[0].toUpperCase()}${gone.kept.slice(1)}.` : ""}`];
}

/**
 * A coding agent's accounts, as `status` and `agents` say them: who those on are signed in as — each by its label
 * where it has several —, and the others after (`apart`): off, or not signed in. A connected agent has one on at the
 * least (coding-agents.js `stateOf`); one with every account off is "off" itself.
 * @param {any} entry @param {any[]} rows
 */
export function signedInOf(entry, rows) {
  const own = accountsOf(entry, rows);
  const many = own.length > 1;
  const accounts = own.map((r) => ({
    id: String(r.upstream), label: accountLabel(r), off: r.off === true, signedIn: signedInWords(r),
    ...(r.workerHistory ? { workerHistory: r.workerHistory } : {}),
    ...(r.workerFor ? { workerFor: r.workerFor } : {}),
  }));
  const signedIn = accounts.filter((a) => !a.off && a.signedIn).map((a) => (many ? `${a.label} (${a.signedIn})` : a.signedIn)).join(", ");
  const apart = many ? accounts.filter((a) => a.off || !a.signedIn).map((a) => `${a.label} ${a.off ? "off" : "not signed in"}`) : [];
  return { accounts, signedIn, apart };
}

/**
 * Who a sign-in row says is signed in, in a few words, or "" where no one is: someone signed in as nobody said whom
 * (services/agent-accounts.js `signedIn`: a turn its agent served, a CLI that says only yes) is signed in too.
 * @param {any} row
 */
export function signedInWords(row) {
  const a = row?.account;
  if (!a || a.signedOut) return "";
  const id = a.identity;
  if (!id) return a.identitySource ? "whom it did not say" : "";
  if (id.kind === "none") return "";
  return [id.label || id.email || (id.kind === "api-key" ? "an API key" : id.kind), id.plan].filter(Boolean).join(" · ");
}

/** A time ahead in a few words: "39 min", "2 h 14 min", "3 days". @param {number} ms */
const aheadWords = (ms) => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60 ? `${m} min` : m < 24 * 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${Math.round(m / (24 * 60))} day${Math.round(m / (24 * 60)) === 1 ? "" : "s"}`;
};

/**
 * One account's plan as `filament agents limits` says it (GET /api/agent-accounts row): where it stands — `ready` (a
 * turn can run on it), `near` (it can, its fullest window near its limit or past it with extra usage paying), `spent`
 * (the plan stops its turns until `freeAt`), `out` (nobody signed in), `gone` (its agent's program isn't on this
 * computer: no turn runs on it here, whatever its plan says), `unknown` (nothing said yet: it counts in none) —, its
 * fullest window, and its words with the line that moves it on. The same reading as the Library's Accounts & limits
 * row (src/ui/lib/accounts.js `limitsGlance`: the page's code is no command line's to import).
 * @param {any} row @param {{ several: boolean, now: number }} o  `several`: its agent has more than one account on
 * @returns {{ state: "ready" | "near" | "spent" | "out" | "gone" | "unknown", window: { label: string, usedPercent: number | null, resetsAt: number | null } | null, freeAt: number | null, words: string }}
 */
export function limitOf(row, { several, now }) {
  const a = row?.account;
  const account = several ? ` --account ${accountWord(row)}` : "";
  // Its program gone is said first: a check reads nothing of an agent that isn't here.
  if (row.here === false) return { state: "gone", window: null, freeAt: null, words: `its program isn't on this computer: filament agents install ${row.agent || row.upstream}` };
  if (!a || !(a.signedOut || a.identity || a.identitySource))
    return { state: "unknown", window: null, freeAt: null, words: `nothing said yet: filament agents check ${row.agent || row.upstream}${account} reads it` };
  if (a.signedOut) return { state: "out", window: null, freeAt: null, words: `nobody is signed in: filament agents sign-in ${row.agent || row.upstream}${account}` };
  const w = (a.windows || []).find((/** @type {any} */ x) => x.id === a.fullest) || null;
  const window = w ? { label: String(w.label || w.id), usedPercent: typeof w.usedPercent === "number" ? w.usedPercent : null, resetsAt: typeof w.resetsAt === "number" ? w.resetsAt : null } : null;
  const resets = window?.resetsAt != null && window.resetsAt > now ? `, resets in ${aheadWords(window.resetsAt - now)}` : "";
  if (a.spent) {
    const free = typeof a.freeAt === "number" && a.freeAt > now ? a.freeAt : null;
    // Antigravity's groups each spent, where they bound every model it runs: no one window says it.
    const groups = modelGroups(a.windows || []);
    const everyGroup = groups.length > 1 && groups.every((g) => g.spent) && !(a.windows || []).some((/** @type {any} */ x) => x.state === "spent" && !x.models?.length);
    const what = everyGroup ? "every model group spent" : window && w?.state === "spent" ? `${window.label} spent` : "the plan stopped its turns";
    return { state: "spent", window, freeAt: free, words: `${what}${free ? `: ${everyGroup ? "one has room again" : "free again"} in ${aheadWords(free - now)}` : ""}` };
  }
  if (!window) return { state: "ready", window: null, freeAt: null, words: a.noWindows ? String(a.noWindows) : "no plan window read yet: its agent reports them with its turns" };
  const share = window.usedPercent == null ? "" : ` ${Math.round(window.usedPercent)}%`;
  if (w.state === "spent")
    return { state: "near", window, freeAt: null, words: a.extraCovers ? `${window.label} spent, extra usage pays past it${resets}` : `${window.label} spent for ${(w.models || []).join(", ") || "some models"}, the others have room${resets}` };
  return { state: w.state === "warning" ? "near" : "ready", window, freeAt: null, words: `${window.label}${share}${w.state === "warning" ? ", near its limit" : ""}${resets}` };
}

/**
 * Every account on, as `filament agents limits` lists them: each with `limitOf`, and how many a turn can run on now of
 * those that said how they stand. @param {any[]} rows  GET /api/agent-accounts `agents` @param {number} [now]
 */
export function limitsOf(rows, now = Date.now()) {
  const on = rows.filter((r) => r && r.off !== true);
  /** @param {any} r */
  const agentOf = (r) => String(r.agent || r.upstream);
  const accounts = on.map((r) => ({ upstream: String(r.upstream), name: String(r.name || r.upstream), agent: agentOf(r), label: accountLabel(r), ...limitOf(r, { several: on.filter((x) => agentOf(x) === agentOf(r)).length > 1, now }) }));
  const said = accounts.filter((x) => x.state !== "unknown");
  const priorities = [];
  const seen = new Set();
  for (const row of rows) {
    const policy = row?.priority?.policy;
    if (!policy || seen.has(row.agent)) continue;
    seen.add(row.agent);
    const { failover, askHandoff } = row.priority;
    priorities.push({
      agent: row.agent, order: policy.order, failover, askHandoff,
      returnToPrimary: !!policy.returnToPrimary, onPaymentDenied: policy.onPaymentDenied || "skip",
      paidBlocked: policy.blockPaid === true || policy.monthlyLimitCents != null,
      monthlyLimitCents: policy.monthlyLimitCents ?? null,
      accounts: policy.order.map((upstream) => {
        const item = rows.find((x) => x?.upstream === upstream);
        const payment = item?.priority?.payment;
        return { upstream, off: !item || !!item.off, billing: payment?.billing || null,
          until: (payment?.remainingMs ?? payment?.until - now) > 0 ? payment.until : null, busy: !!payment?.busy };
      }),
    });
  }
  return { accounts, ready: said.filter((x) => x.state === "ready" || x.state === "near").length, on: said.length,
    ...(priorities.length ? { priorities } : {}) };
}

/**
 * The key a key's way signs in with (the review of 11-10: Codex's OpenAI API key, a key an ACP agent reads from a
 * variable): typed as stars, or piped in (`--key-stdin`) — never given on the command line.
 * @param {Ctx} ctx @param {any} way @param {string} id
 */
async function wayKey({ term, flags }, way, id) {
  const piped = `… | filament agents sign-in ${id} --way ${way.id} --key-stdin`;
  if (flags["key-stdin"] === true && term.input.isTTY) throw new CliError(`--key-stdin reads a key piped in (${piped}): at a terminal, leave it out and type the key: it shows as stars`, EXIT.usage);
  if (flags["key-stdin"] !== true && !term.tty) throw new CliError(`a key is typed at a terminal, or piped in: ${piped}`, EXIT.needsPerson);
  const key = flags["key-stdin"] === true ? await readAll(term.input) : await askSecret(term, `Paste your ${way.label || way.name} (it shows as stars):`);
  if (!key) throw new CliError("no key given: nothing was signed in", EXIT.usage);
  return key;
}

/**
 * What a key's way signs in with: the key Filament keeps for one of its providers that the way takes (`--from <its
 * upstream>`, or picked at the terminal from those the way offers), which goes from Filament's configuration to the
 * agent and never through here; else a key typed or piped in (`wayKey`).
 * @param {Ctx} ctx @param {any} way @param {string} id @returns {Promise<{ from: string } | { key: string }>}
 */
async function wayKeyOrHeld(ctx, way, id) {
  const { term, flags } = ctx;
  /** @type {{ upstream: string, name: string }[]} */
  const held = Array.isArray(way.held) ? way.held : [];
  const from = flagValue(flags, "from");
  if (from) {
    if (!held.some((k) => k.upstream === from)) throw new CliError(held.length ? `${way.name} takes the key Filament keeps for ${held.map((k) => k.upstream).join(" or ")}, not ${from}` : `Filament keeps no key ${way.name} takes: paste one`, EXIT.usage);
    return { from };
  }
  if (held.length && term.tty && flags["key-stdin"] !== true) {
    const i = await askChoice(term, `Sign in with which ${way.label || way.name}?`, [...held.map((k) => `The key Filament keeps for ${k.upstream} (${k.name})`), "Paste a key"]);
    if (i < held.length) return { from: held[i].upstream };
  }
  return { key: await wayKey(ctx, way, id) };
}

/**
 * Sign a coding agent in (POST /api/agent-accounts/:id/sign-in): a way chosen where it has several (`--way`, or at the
 * terminal); a browser's page opened, its code shown — or, where the agent opens its page itself, said so; a key's way's
 * key typed or piped in (`wayKey`); a terminal's line given to the person to run — Filament's own terminal is not theirs
 * here — and checked once they say it is done. Waits for the sign-in to end, up to 15 minutes: the end that came after
 * the sign-in began, both moments Filament's own (the re-read of 11-11: held against this machine's clock, another
 * machine's Filament a second behind never showed the end). → whether it signed in, or its key is kept.
 * @param {Ctx} ctx @param {string} word
 */
export async function signIn(ctx, word) {
  const { client, term, out, flags, signal } = ctx;
  const row = await accountOf(client, word, { account: accountFlag(flags), term, signIn: true });
  const id = String(row.upstream);
  const path = `/agent-accounts/${encodeURIComponent(id)}`;
  /** @type {any} */
  let r = await client.post(`${path}/sign-in`, flagValue(flags, "way") ? { way: flagValue(flags, "way") } : {});
  if (r.choose) {
    // Where a page opened here would not come back — no screen here, or another machine's Filament —, a way that
    // finishes from a browser elsewhere (`far`, Codex's code) comes first, as the harness's sheet picks it there (the
    // swarm's review of 11-10: Codex's page way, first, came back to localhost on Filament's computer alone).
    const elsewhere = !screenHere() || !!client.remote;
    /** @type {any[]} */
    const ways = elsewhere ? [...r.choose.filter((/** @type {any} */ x) => x?.far), ...r.choose.filter((/** @type {any} */ x) => !x?.far)] : r.choose;
    // A key's way named by --way comes back to be given its key.
    let w = ways.find((x) => x.id === flagValue(flags, "way") && x.kind === "key");
    if (!w) {
      if (!term.tty) throw new CliError(`${row.name} signs in more than one way: give --way, one of ${ways.map((x) => x.id).join(", ")}`, EXIT.needsPerson);
      w = ways[await askChoice(term, `How should ${row.name} sign in?`, ways.map((x) => `${x.name}${x.description ? ` — ${x.description}` : ""}`))];
    }
    r = await client.post(`${path}/sign-in`, { way: w.id, ...(w.kind === "key" ? await wayKeyOrHeld(ctx, w, id) : {}) });
  }
  const s = r.signIn;
  if (s?.kind === "browser" && !s.url) {
    out(`Signing ${row.name} in with ${s.name}: it carries it out itself, and may open its sign-in page in a browser on Filament's computer.`);
  } else if (s?.kind === "browser") {
    out(`Signing ${row.name} in, in your browser${s.code ? ` — type this code there: ${s.code}` : ""}:\n  ${s.url}`);
    // Its address said just above: where it can't open here, nothing more to say.
    openPage(String(s.url), flags);
  } else if (s?.kind === "key") {
    out(`Signing ${row.name} in with ${s.name}…`);
  } else {
    // A terminal's sign-in: the person runs it in a terminal of their own, and Filament checks it after. One this call
    // started in Filament's own terminal is taken back — not one the person started in the harness before it
    // (`already`, Filament's own word), which is theirs to finish there.
    const line = String(s?.line || r.line || "");
    if (s?.kind === "terminal" && r.already === true) throw new CliError(`${row.name} is signing in in Filament's terminal already: finish it there (filament open), then filament agents check ${id}`, EXIT.needsPerson);
    if (s?.kind === "terminal") await client.post(`${path}/sign-in/cancel`, {}).catch(() => {});
    if (!term.tty) throw new CliError(`${row.name} signs in at a terminal: run \`${line}\`, then filament agents check ${id}`, EXIT.needsPerson);
    out(`${row.name} signs in at a terminal. In another terminal, run:\n  ${line}`);
    await askLine(term, "Press Enter once it says you are signed in:");
    const checked = await client.post(`${path}/check`, {});
    const who = signedInWords(checked.agent);
    out(who ? `✓ ${row.name} is signed in: ${who}.` : `✗ ${row.name} is not signed in yet: run \`${line}\` again, then filament agents check ${id}.`);
    return !!who;
  }
  out("Waiting for the sign-in to finish (Ctrl+C stops waiting; it goes on in the browser)…");
  for (const end = Date.now() + 15 * 60_000; Date.now() < end; ) {
    await pause(2000, signal);
    /** @type {any} */
    const now = ((await client.get("/agent-accounts")).agents || []).find((/** @type {any} */ x) => x.upstream === id);
    const last = now?.lastSignIn;
    if (now && !now.signingIn && last && Number(last.at) >= Number(s.at)) {
      if (last.outcome === "signed-in") out(`✓ ${row.name} is signed in${signedInWords(now) ? `: ${signedInWords(now)}` : ""}.`);
      // A key nothing could check: kept, and neither signed in nor refused until a turn tries it.
      else if (last.outcome === "key-kept") out(`Key kept; ${row.name}'s next turn tries it.`);
      else out(`✗ ${row.name}'s sign-in ${last.outcome === "cancelled" ? "was cancelled" : "failed"}${last.error ? `: ${last.error}` : ""}.`);
      return last.outcome === "signed-in" || last.outcome === "key-kept";
    }
  }
  throw new CliError(`${row.name}'s sign-in did not finish within 15 minutes`, EXIT.failed);
}
