// @ts-check
// Teams became orchestrators (the plan's p8): once, at start, before a chat is read, what Teams left in the data folder
// moves onto orchestrator cards and `model.meta`, and a record of it is kept (`teams-moved.json`) so it moves once.
// - First (`keepTeamsBefore`, before the card store is made): what Teams left is read and kept in the record as it
//   stands — teams.json, what was set in place on the shipped leads (which the card store reads as none), your
//   defaults' team settings, and whether Teams were on — so a start cut halfway reads the same on the next: the card
//   store and the config write what Teams left in their files back as they hold it, whatever they save.
// - Your teams (teams.json `teams`) each become an orchestrator of yours under the team's key where a tag can be it
//   (core/legacy-teams.js `cardFromTeam`); a team whose lead is gone moves nothing, said. Each team's tag is kept in the
//   record before its card is made, so a start cut between the two makes it under that tag, never a second one.
// - A shipped team you changed (teams.json `shipped`, or its lead's card set in place in agents.json, which goes with
//   the lead): only its models, onto Orchestrator or Bug Hunter where those name none of their own; its words, name,
//   members or check, a custom orchestrator of its own.
// - A chat a team led (core/legacy-teams.js `chatMove`) runs as that team's orchestrator: one your defaults had a team
//   lead too, since your defaults cannot name an orchestrator.
// A card the store refuses (its words, a tag) is said and not tried again; a failure that may pass (a file another
// program holds) throws, and the next start goes on where this one stopped. teams.json is left as it is, so an older
// Filament reads it again. What moved and what could not are said in the log and kept for the left bar's card
// (`ui.notices.teamsMoved`); a flow's box that names a team reads the same record (`movedTeams`).
import { tryRemoveFileSync } from "../files/remove-tree.js";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LEGACY_LEADS, LEGACY_LEAD_TO_META, LEGACY_TEAM_TO_META, cardFromTeam, chatMove, effortsFor, effortsLost, plainKey } from "../core/legacy-teams.js";
import { cardTag, savedTag } from "../services/agent-cards.js";
import { flatten, unflatten } from "../services/session-settings.js";

export const TEAMS_MOVED_FILE = "teams-moved.json";

/** What a shipped team's own words are: changed, it becomes an orchestrator of its own, not the shipped one. */
const TEAM_WORDS = Object.freeze(["name", "lead", "members", "readOnly", "check"]);
/** What of a shipped lead's card set in place is its words, not its models, and an orchestrator keeps. */
const LEAD_TEXTS = Object.freeze(["goodFor", "thinks"]);
const LEAD_LISTS = Object.freeze(["mayRun", "toolsOff"]);
/** The names the shipped teams had. */
const SHIPPED_NAMES = Object.freeze(/** @type {Record<string, string>} */ ({ builders: "Builders", bughunters: "BugHunters" }));
/**
 * The shipped teams' own words as they last shipped, `members` by the first 16 hex of its JSON's sha256: teams.json's
 * `shipped` entry kept only a field that differed from them, but a file Teams never wrote again may hold one that
 * does not, which is no change.
 */
const SHIPPED_AS = Object.freeze(/** @type {Record<string, Record<string, unknown>>} */ ({
  builders: { name: "Builders", lead: "buildlead", readOnly: false, check: null, members: "9ee96c66967464e7" },
  bughunters: { name: "BugHunters", lead: "huntlead", readOnly: true, check: null, members: "a6e3916ab9c1c5e3" },
}));
/** The words a shipped team's entry changed: each of its own whose field differs from what shipped. @param {string} key @param {Record<string, any>} team */
const changedWords = (key, team) =>
  TEAM_WORDS.filter((k) => {
    if (team[k] === undefined) return false;
    const was = SHIPPED_AS[key]?.[k];
    if (k === "members") return createHash("sha256").update(JSON.stringify(team[k])).digest("hex").slice(0, 16) !== was;
    if (k === "readOnly") return (team[k] === true) !== was;
    if (k === "check") return !!team[k] && team[k] !== was;
    return team[k] !== was;
  });
/** The chats your defaults had a team lead: a harness chat, and its fork. */
const LED_KINDS = Object.freeze(["interactive", "fork"]);
/** What of your defaults (`sessions.defaults`) said a team leads a chat. */
const ENGINE_KEYS = Object.freeze(["mode", "team", "teamWorkers", "teamEffort"]);

/**
 * @typedef {{ teamsOn: boolean, teams: Record<string, any>, shipped: Record<string, any>, leadSets: Record<string, any>,
 *   defaults: { engine: Record<string, any>, byTeam: Record<string, any> | null } }} Source  what Teams left, as the first
 *   start after them read it: teams.json's teams and shipped teams, what was set in place on the shipped leads
 *   (agents.json `shipped`), your defaults' team settings, and whether Teams were on (config/store.js `retired`)
 * @typedef {{ version: 1, at: number, source: Source | null, teams: Record<string, string>, done: string[], cards: boolean,
 *   chats: boolean, noticed: boolean, said: string[] }} Moved  `teams`: each team key by the orchestrator it is (or is
 *   being made); `done`: each team handled, made or said lost; `cards`, `chats`: each step done; `said`: what the
 *   person is told, and `noticed`: handed to the left bar's card
 */

/**
 * A JSON file of the data folder as it is on disk: `value` null where there is none; `broken` where it is there and
 * no JSON object. One the system will not read now (another program holds it) throws, so a start never takes it for
 * none: the next reads it again.
 * @param {string} file @returns {{ value: Record<string, any> | null, broken: boolean }}
 */
function fileOf(file) {
  /** @type {string} */
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (/** @type {any} */ e) {
    if (e?.code === "ENOENT") return { value: null, broken: false };
    throw e;
  }
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? { value: v, broken: false } : { value: null, broken: true };
  } catch {
    return { value: null, broken: true };
  }
}
/** @param {unknown} v @returns {Record<string, any>} */
const objOf = (v) => (v && typeof v === "object" && !Array.isArray(v) ? /** @type {Record<string, any>} */ (v) : {});
/** @param {unknown} v @returns {string[]} */
const stringsOf = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === "string") : []);

/** @param {unknown} v @returns {Source | null} */
function sourceOf(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const s = /** @type {Record<string, any>} */ (v);
  return {
    teamsOn: s.teamsOn === true,
    teams: objOf(s.teams),
    shipped: objOf(s.shipped),
    leadSets: objOf(s.leadSets),
    defaults: { engine: objOf(s.defaults?.engine), byTeam: s.defaults?.byTeam && typeof s.defaults.byTeam === "object" ? s.defaults.byTeam : null },
  };
}

/** @param {string} dataDir @returns {Moved} */
function movedOf(dataDir) {
  const { value: raw, broken } = fileOf(join(dataDir, TEAMS_MOVED_FILE));
  // Written whole or not at all (`keep`): one that does not read was changed by hand, and a fresh record over it would
  // make every team's card again.
  if (broken) throw new Error(`teams moved: ${TEAMS_MOVED_FILE} does not read as JSON, so nothing more moves until it does`);
  return {
    version: 1,
    at: Number(raw?.at) || 0,
    source: sourceOf(raw?.source),
    teams: Object.fromEntries(Object.entries(objOf(raw?.teams)).filter(([, t]) => typeof t === "string")),
    done: stringsOf(raw?.done),
    cards: raw?.cards === true,
    chats: raw?.chats === true,
    noticed: raw?.noticed === true,
    said: stringsOf(raw?.said),
  };
}
/** @param {string} dataDir @param {Moved} moved */
function keep(dataDir, moved) {
  const file = join(dataDir, TEAMS_MOVED_FILE);
  mkdirSync(dataDir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(moved, null, 2), { flush: true });
    renameSync(tmp, file);
  } catch (e) {
    tryRemoveFileSync(tmp);
    throw e;
  }
}

/** Each data folder's teams by the orchestrators they moved onto, once the move of the cards is done: it moves no more. */
const settled = new Map();
/** The data folders whose record did not read, said once each. */
const unreadSaid = new Set();

/**
 * Each team key by the orchestrator it moved onto, as the record keeps it: a flow's box that names a team runs that
 * orchestrator (core/legacy-teams.js `legacyTeamAgent`). Null until the move of the cards is done — a start that has
 * not made them yet, or a record that does not read, said once in the log —, so a flow's file keeps the team's key
 * for the start that makes them (services/flow-store.js, saved-flows.js). Never throws; read from disk until settled.
 * @param {string} dataDir @param {(level: string, msg: string) => void} [log] @returns {Readonly<Record<string, string>> | null}
 */
export function movedTeams(dataDir, log = () => {}) {
  const had = settled.get(dataDir);
  if (had) return had;
  try {
    const moved = movedOf(dataDir);
    if (!moved.cards) return null;
    const teams = Object.freeze({ ...moved.teams });
    settled.set(dataDir, teams);
    return teams;
  } catch (/** @type {any} */ e) {
    if (!unreadSaid.has(dataDir)) {
      unreadSaid.add(dataDir);
      log("warn", `teams moved: what moved could not be read (${e?.message || e}): a flow's box that names a team keeps its key until it can`);
    }
    return null;
  }
}

/**
 * The tag an orchestrator made from a team takes: its key where a card you save can take it and none holds it, else
 * the key made a tag (a letter first, 24 characters at most, none of Filament's own commands) with -2, -3… until one is
 * free; null where none can be made. `taken`: a card holds it, one the store keeps but cannot use too.
 * @param {string} key @param {(tag: string) => boolean} taken
 */
export function tagFor(key, taken) {
  const fits = (/** @type {string} */ t) => savedTag(t) === t;
  let base = plainKey(key).replace(/^[^a-z]+/, "").slice(0, 24).replace(/-+$/, "");
  if (!fits(base)) base = `team-${plainKey(key)}`.slice(0, 24).replace(/-+$/, "");
  if (!cardTag(base)) return null;
  if (fits(base) && !taken(base)) return base;
  for (let n = 2; n < 100; n++) {
    const t = `${base.slice(0, 24 - String(n).length - 1).replace(/-+$/, "")}-${n}`;
    if (fits(t) && !taken(t)) return t;
  }
  return null;
}

/** Your defaults' team settings, nested, and nothing else of them. @param {unknown} defaults */
function teamDefaultsOf(defaults) {
  const d = unflatten(flatten(objOf(defaults)));
  const engine = objOf(d.engine);
  const byTeam = objOf(d.subagents).byTeam;
  return { engine: Object.fromEntries(ENGINE_KEYS.filter((k) => engine[k] !== undefined).map((k) => [k, engine[k]])), byTeam: byTeam && typeof byTeam === "object" ? byTeam : null };
}

/**
 * What Teams left, read once and kept in the record as it stands, before the card store is made. A record that has it
 * already is left as it is; one this fails to keep is read again by the next start, from the files the card store and
 * the config write back as they held them (agent-cards.js `leadSets`, config/store.js `RETIRED_KEPT`).
 * @param {{ dataDir: string, teamsOn: boolean, defaults?: unknown }} o  `teamsOn`: Teams were on (config/store.js
 *   `retired`); `defaults`: your defaults for chats as the config holds them (`sessions.defaults`)
 * @returns {Moved}
 */
export function keepTeamsBefore({ dataDir, teamsOn, defaults = null }) {
  const moved = movedOf(dataDir);
  if (moved.source) return moved;
  const teamsFile = fileOf(join(dataDir, "teams.json"));
  const agentsFile = fileOf(join(dataDir, "agents.json"));
  const sets = objOf(agentsFile.value?.shipped);
  const next = {
    ...moved,
    at: Date.now(),
    said: [
      ...moved.said,
      ...(teamsFile.broken ? ["Not moved: your teams: teams.json does not read as JSON"] : []),
      ...(agentsFile.broken ? ["Not moved: what was set on Builders' and BugHunters' leads: agents.json does not read as JSON"] : []),
    ],
    source: {
      teamsOn: teamsOn === true,
      teams: objOf(teamsFile.value?.teams),
      shipped: objOf(teamsFile.value?.shipped),
      leadSets: Object.fromEntries(Object.values(LEGACY_LEADS).filter((t) => Object.hasOwn(sets, t)).map((t) => [t, sets[t]])),
      defaults: teamDefaultsOf(defaults),
    },
  };
  keep(dataDir, next);
  return next;
}

/**
 * Your teams and the shipped ones you changed, onto orchestrator cards: once (`cards` kept), from what
 * `keepTeamsBefore` kept. A start cut halfway goes on where it stopped (`done`, and each tag kept before its card).
 * @param {{ dataDir: string, cards: any, log?: (level: string, msg: string) => void }} o  `cards`: the card store
 * @returns {Moved}
 */
export function moveTeamCards({ dataDir, cards, log = () => {} }) {
  const moved = movedOf(dataDir);
  if (moved.cards) return moved;
  if (!moved.source) throw new Error("teams moved: what Teams left was not read first (keepTeamsBefore)");
  const { teams: own, shipped, leadSets } = moved.source;
  /** @type {Moved} */
  const state = { ...moved, teams: { ...moved.teams }, done: [...moved.done], said: [...moved.said] };
  const save = () => keep(dataDir, { ...state, at: Date.now() });
  /** @param {string} line @param {"info" | "warn"} level */
  const say = (line, level) => {
    state.said.push(line);
    log(level, `teams moved: ${line}`);
  };
  /** @param {string} done */
  const finish = (done) => {
    state.done.push(done);
    save();
  };
  /** A tag as the card store reads it: a plugin's agent's kept whole. @param {unknown} v */
  const tagIn = (v) => cardTag(v) ?? plainKey(v);
  const taken = (/** @type {string} */ t) => !!cards.find(t) || cards.held().some((/** @type {{ tag: string }} */ h) => h.tag === t);
  const isWorker = (/** @type {string} */ t) => {
    const c = cards.find(t);
    return !!c && !c.meta && !c.partOf;
  };
  /** A lead card's words and models, or null where it is gone. @param {string} tag */
  const leadOf = (tag) => {
    const c = cards.find(tag);
    return c ? { goodFor: c.goodFor, thinks: c.thinks, toolsOff: c.toolsOff, mayRun: c.mayRun, models: c.models, efforts: c.efforts } : null;
  };
  /** The shipped orchestrator a team of yours is an orchestrator like: Bug Hunter for one that read only. @param {boolean} readOnly */
  const metaFor = (readOnly) => (readOnly ? "bughunter" : "orchestrator");
  /**
   * What was set in place on a shipped lead (agents.json `shipped`, kept by `keepTeamsBefore`) over its card: its
   * words and lists, and its models at their efforts. @param {string} leadTag @returns {Record<string, any>}
   */
  const setOn = (leadTag) => {
    const leadSet = objOf(leadSets[leadTag]);
    const models = stringsOf(leadSet.models);
    return {
      ...Object.fromEntries(LEAD_TEXTS.filter((k) => typeof leadSet[k] === "string").map((k) => [k, leadSet[k]])),
      ...Object.fromEntries(LEAD_LISTS.filter((k) => Array.isArray(leadSet[k])).map((k) => [k, stringsOf(leadSet[k])])),
      ...(models.length ? { models, efforts: objOf(leadSet.efforts) } : {}),
    };
  };

  /**
   * One team made an orchestrator, once (`done`): its tag kept before its card is made. A card already under its tag is
   * the one a cut start made: kept, its lines said again.
   * @param {string} done @param {string} key @param {Record<string, any>} team @param {any} lead @param {string} from
   *   `from`: the shipped orchestrator whose words lead it
   * @param {{ goodFor: string, thinks: string } | null} base  that orchestrator's words ahead of a lead of yours'
   */
  const make = (done, key, team, lead, from, base) => {
    const name = String(team.name || key);
    /** @type {string | null} */
    let tag = state.teams[key] ?? null;
    if (!tag) {
      tag = tagFor(key, taken);
      if (!tag) {
        say(`Not moved: ${name}: no agent's tag can be made from \`${key}\``, "warn");
        return finish(done);
      }
      state.teams[key] = tag;
      save();
    }
    const { input, lost } = cardFromTeam(team, { tag, lead, base, isWorker, tagIn });
    if (!cards.find(tag))
      try {
        cards.create({ ...input, from });
      } catch (/** @type {any} */ e) {
        // A failure the store did not refuse in words (`status`) may pass: the next start tries it again.
        if (!e?.status) throw e;
        delete state.teams[key];
        say(`Not moved: ${name}: ${String(e?.message || e).replace(/\.$/, "")}`, "warn");
        return finish(done);
      }
    say(`${name} is now the orchestrator @${tag}`, "info");
    for (const l of lost) say(`Not moved: ${name}: ${l}`, "warn");
    finish(done);
  };

  for (const [key, raw] of Object.entries(own)) {
    if (state.done.includes(key)) continue;
    const team = objOf(raw);
    const leadTag = tagIn(team.lead);
    // A lead Filament shipped went with Teams: its team takes the words of the orchestrator doing that work now. A lead
    // of yours keeps its words, after an orchestrator's.
    const shippedMeta = Object.hasOwn(LEGACY_LEAD_TO_META, leadTag) ? LEGACY_LEAD_TO_META[leadTag] : null;
    const card = leadOf(shippedMeta ?? leadTag);
    // Builders' or BugHunters' lead ran it as it was set in place: its words, and the models a team naming none ran on.
    const lead = card && shippedMeta ? { ...card, ...setOn(leadTag) } : card;
    if (!lead) {
      say(`Not moved: ${String(team.name || key)}: its lead \`@${leadTag}\` is gone, so nothing of it could move`, "warn");
      finish(key);
      continue;
    }
    const from = shippedMeta ?? metaFor(team.readOnly === true);
    make(key, key, team, lead, from, shippedMeta ? null : leadOf(from));
  }

  for (const [key, leadTag] of Object.entries(LEGACY_LEADS)) {
    const done = `shipped:${key}`;
    if (state.done.includes(done)) continue;
    const meta = LEGACY_TEAM_TO_META[key];
    const team = objOf(shipped[key]);
    const leadSet = objOf(leadSets[leadTag]);
    const { models: _models, efforts: _efforts, ...set } = setOn(leadTag);
    const leadModels = Array.isArray(team.leadModels) ? team.leadModels : team.leadModel ? [team.leadModel] : stringsOf(leadSet.models);
    const leadEfforts = team.leadEfforts ?? leadSet.efforts;
    if (changedWords(key, team).length || Object.keys(set).length) {
      // Changed words: an orchestrator of its own. Its lead a card of yours: that card's words after the orchestrator's;
      // else the shipped orchestrator's, with what was set in place on its lead over them.
      const readOnly = team.readOnly !== undefined ? team.readOnly === true : key === "bughunters";
      const ownTag = team.lead !== undefined ? tagIn(team.lead) : null;
      const ownLead = ownTag && !Object.hasOwn(LEGACY_LEAD_TO_META, ownTag) ? leadOf(ownTag) : null;
      const base = leadOf(meta);
      const lead = ownLead ?? (base ? { ...base, ...set } : null);
      make(done, key, { name: SHIPPED_NAMES[key], members: [], ...team, readOnly, leadModels, leadEfforts }, lead, ownLead ? metaFor(readOnly) : meta, ownLead ? leadOf(metaFor(readOnly)) : null);
      continue;
    }
    // Its models alone: onto the shipped orchestrator, where it names none of its own.
    const card = cards.find(meta);
    const workerModels = Array.isArray(team.models) ? stringsOf(team.models).slice(0, 6) : [];
    const lead = stringsOf(leadModels).slice(0, 6);
    if (card && (lead.length || workerModels.length)) {
      /** @type {Record<string, any>} */
      const update = {};
      const same = (/** @type {readonly string[]} */ a, /** @type {readonly string[]} */ b) => a.length === b.length && a.every((m, i) => m === b[i]);
      // Its efforts each a level a card takes: a word that is none is dropped alone, said, and its models go on.
      const leadKept = effortsFor(leadEfforts, lead);
      const workersKept = effortsFor(team.efforts, workerModels);
      // A list it names already is its own, said, unless it is this one (a start cut after its update).
      if (lead.length && !card.models?.length) {
        Object.assign(update, { models: lead, efforts: leadKept.efforts });
        for (const l of effortsLost("its lead's", leadKept.dropped)) say(`Not moved: ${SHIPPED_NAMES[key]}: ${l}`, "warn");
      }
      else if (lead.length && !same(card.models, lead)) say(`Not moved: ${SHIPPED_NAMES[key]}' lead models: ${card.name} names models of its own`, "warn");
      if (workerModels.length && !card.workers?.models?.length) {
        update.workers = { ...card.workers, models: workerModels, efforts: workersKept.efforts };
        for (const l of effortsLost("its workers'", workersKept.dropped)) say(`Not moved: ${SHIPPED_NAMES[key]}: ${l}`, "warn");
      }
      else if (workerModels.length && !same(card.workers?.models || [], workerModels)) say(`Not moved: ${SHIPPED_NAMES[key]}' workers' models: ${card.name} names its workers' models already`, "warn");
      if (Object.keys(update).length)
        try {
          cards.update(meta, update);
          say(`${SHIPPED_NAMES[key]}' models are now ${card.name}'s`, "info");
        } catch (/** @type {any} */ e) {
          if (!e?.status) throw e;
          say(`Not moved: ${SHIPPED_NAMES[key]}' models: ${String(e?.message || e).replace(/\.$/, "")}`, "warn");
        }
    }
    finish(done);
  }

  state.cards = true;
  save();
  return movedOf(dataDir);
}

/**
 * The chats a team led, onto its orchestrator: once (`chats` kept), before a chat runs, from what `keepTeamsBefore`
 * kept. A harness chat your defaults had a team lead moves too, unless its own settings name another engine.
 * @param {{ dataDir: string, archive: any, patch: (chainId: string, patch: any) => { errors: string[] }, log?: (level: string, msg: string) => void }} o
 *   `patch`: a chat's settings write (memory's `patchSessionSettings`)
 * @returns {Moved}
 */
export function moveTeamChats({ dataDir, archive, patch, log = () => {} }) {
  const moved = movedOf(dataDir);
  if (moved.chats) return moved;
  if (!moved.source) throw new Error("teams moved: what Teams left was not read first (keepTeamsBefore)");
  // A chat a team of yours led runs as the card that team became: with none made yet it would read as lost for good.
  if (!moved.cards) throw new Error("teams moved: the teams' cards were not made first (moveTeamCards)");
  const { teamsOn, defaults } = moved.source;
  /** @param {string} key */
  const tagOf = (key) => moved.teams[key] ?? (Object.hasOwn(LEGACY_TEAM_TO_META, key) ? LEGACY_TEAM_TO_META[key] : null);
  // Your defaults had a team lead every harness chat that named no engine of its own: each is read under them.
  const byDefaults = teamsOn && defaults.engine.mode === "team";
  /** @type {{ id: string, settings: unknown }[]} */
  const rows = byDefaults ? archive.chainIds().map((/** @type {string} */ id) => ({ id, settings: archive.chainSettings(id) })) : archive.chainLayers({ has: "team" });
  let n = 0;
  let dropped = 0;
  let failed = 0;
  /** @type {Set<string>} */
  const lost = new Set();
  for (const { id, settings } of rows) {
    const head = archive.chainHead(id);
    const kind = head?.kind ?? null;
    const own = unflatten(flatten(objOf(settings)));
    // Your defaults reached only the chats Filament made (session-settings.js `chainBeneath`), never an outside client's.
    const layer =
      byDefaults && LED_KINDS.includes(kind) && head?.native === true
        ? { ...own, engine: { ...defaults.engine, ...objOf(own.engine) }, subagents: { ...(defaults.byTeam ? { byTeam: defaults.byTeam } : {}), ...objOf(own.subagents) } }
        : own;
    const move = chatMove(layer, { kind, teamsOn, tagOf });
    if (!move) continue;
    if ("lost" in move) {
      lost.add(move.lost);
      continue;
    }
    const r = patch(id, move.patch);
    if (r.errors?.length) {
      log("warn", `teams moved: chat ${id} stays as it was (${r.errors.join("; ")})`);
      failed++;
      continue;
    }
    n++;
    if (move.dropped) dropped++;
  }
  const led = byDefaults ? tagOf(plainKey(defaults.engine.team)) : null;
  const said = [
    ...(n ? [n === 1 ? "A chat a team led runs as its orchestrator now" : `${n} chats teams led run as their orchestrators now`] : []),
    ...(led ? [`Your defaults had a team lead every chat: a new chat starts on its own model now; pick @${led} in the model picker's Orchestrators tab`] : []),
    ...(dropped ? [`Not moved: how hard the workers of ${dropped === 1 ? "a chat" : `${dropped} chats`} think, picked with no model for them: set it on a model in the chat's Agents tab`] : []),
    ...(failed ? [`Not moved: ${failed === 1 ? "a chat a team led: its settings" : `${failed} chats teams led: their settings`} could not be written (the log says why)`] : []),
    ...[...lost].map((k) => `Not moved: the chats team \`${k}\` led, a team that did not move`),
  ];
  const next = { ...moved, at: Date.now(), chats: true, said: [...moved.said, ...said] };
  keep(dataDir, next);
  for (const s of said) log(s.startsWith("Not moved") ? "warn" : "info", `teams moved: ${s}`);
  return next;
}

/**
 * What the move said, handed once to the left bar's card (`ui.notices.teamsMoved`, which its Don't show again empties):
 * `hand` takes the lines where there are any and they were not handed yet, and the record keeps them as handed only once
 * it returned — a start cut between the two hands them again. → the lines handed, else null.
 * @param {{ dataDir: string, hand: (lines: string[]) => void }} o @returns {string[] | null}
 */
export function teamsNotice({ dataDir, hand }) {
  const moved = movedOf(dataDir);
  if (moved.noticed || !moved.cards || !moved.chats) return null;
  if (moved.said.length) hand(moved.said);
  keep(dataDir, { ...moved, noticed: true });
  return moved.said.length ? moved.said : null;
}
