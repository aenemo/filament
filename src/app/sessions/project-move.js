// @ts-check
// Filing a conversation under another project changes its next working folder. It never carries a file. With `lead`,
// the chat moves to that chat's project and becomes its thread in the same step (the owner's of 12-19: a chat dragged
// onto a chat of another project in the left bar); such a move keeps no Undo, as a thread moves with its lead.
import { isDeepStrictEqual } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { NO_PROJECT_ID, projectIdOf } from "../../core/project-id.js";
import { THREAD_LINK, attachProblem } from "../../core/threads.js";
import { asksLess, chainBeneath, flatten, harnessGlobalLayer, namesMode, resolveSettings, scopeOf, unflatten, valueProblems } from "../../services/session-settings.js";
import { projectFolderOf } from "../../services/project-folder.js";
import { folderThere } from "../../adapters/git/folder-there.js";
import { folderVerdict, folderRefusalOf, shareKeptOut } from "../agent/turn.js";
import { MOVE_WINDOW } from "./move.js";
import { refusal } from "./service.js";

/** @param {any} a @param {any} input @param {import("../everything.js").Everything} everything */
function projectAt(a, input, everything) {
  const outside = input?.outside === true;
  if (outside ? input.project != null : typeof input?.project !== "string" || !input.project.trim())
    throw refusal(400, "Choose one project or No Project.");
  const id = outside ? everything.projectId() : input.project;
  const p = a.getProject(id);
  if (!outside && !p) throw refusal(404, "That project no longer exists on this machine.");
  if (p && a.projectArchived(id)) throw refusal(409, "Unarchive the destination project first.");
  const managed = id === everything.projectId();
  const where = managed ? everything.where() : null;
  if (where?.refused) throw refusal(where.status || 409, where.refused);
  const absent = where?.made === false;
  const cwd = absent ? where.cwd : p?.cwd || where?.cwd;
  if (!cwd || id === NO_PROJECT_ID || !isAbsolute(cwd)) throw refusal(409, "Choose a project with a local working folder.");
  const name = managed ? "No Project" : p.name || cwd;
  return { id, name, cwd, absent, make: !p || absent };
}

/** @param {any} cfg @param {ReturnType<typeof projectAt>} at @param {Set<string>} checked */
function destination(cfg, at, checked) {
  const { id, name, cwd, make } = at;
  if (at.absent) return { id, name, cwd, resolvedCwd: cwd, make: true, identity: null };
  if (!checked.has(cwd) && !shareKeptOut(cfg, cwd)) return { need: cwd };
  const v = folderVerdict(cfg, cwd, { person: true });
  if (!v.ok) {
    if (v.why === "missing") throw refusal(409, `The project folder is missing on this machine. Check ${cwd}.`);
    throw refusal(403, folderRefusalOf(cfg, cwd, v)?.text || "This folder is unavailable.");
  }
  // Imports may name the project through a link. Memory uses its recorded spelling, tools work in its real folder.
  for (const folder of new Set([cwd, v.root])) {
    let need = "";
    const home = projectFolderOf(folder, {
      canRead(path) {
        if (checked.has(path) && !shareKeptOut(cfg, path)) return true;
        need = path;
        return false;
      },
    });
    if (need) {
      if (shareKeptOut(cfg, need)) throw refusal(403, "The repository is on a share this chat cannot use.");
      return { need };
    }
    if (projectIdOf(home) !== (folder === cwd ? id : projectIdOf(folder)))
      throw refusal(409, "The folder now belongs to another project. Check the destination and try again.");
  }
  const st = statSync(v.root, { bigint: true });
  return { id, name, cwd, resolvedCwd: v.root, make, identity: [String(st.dev), String(st.ino), String(st.birthtimeNs)] };
}

/** The next turn takes its starts, tools and approvals from the destination. Session restrictions can only narrow it.
 * @param {any} a @param {any} cfg @param {any} chain @param {string} project @param {any} previous */
function settingsForMove(a, cfg, chain, project, previous) {
  const flat = flatten(chain.settings);
  const before = { ...flat };
  if (flat["model.meta"] || namesMode(flat["model.name"] || chain.model))
    throw refusal(409, "Choose a model without a custom agent or an agent mode before moving this chat.");
  const next = resolveSettings(chainBeneath(a, cfg, { project_id: project, native: true })).flat;
  const current = resolveSettings({ ...chainBeneath(a, cfg, { project_id: chain.project_id, native: true }), session: chain.settings }).flat;
  /** Where the chat's own entries ended up in a merged list, so Undo never imports the other project's rules.
   * @type {Record<string, number[]>} */
  const own = {};
  for (const [path, value] of Object.entries(before)) {
    if (path === "privacy.learn" || path === "privacy.index") {
      if (value !== false || previous?.own[path]) delete flat[path];
    } else if (path === "loop.rules" || path === "privacy.redact" || path === "privacy.bashDeny") {
      const order = ["deny", "review", "ask"];
      const rules = path === "loop.rules";
      const list = Array.isArray(value) ? value : [];
      const kept = previous?.own[path]?.map((/** @type {number} */ i) => list[i]) || list;
      const mine = kept.filter((/** @type {any} */ r) => !rules || order.includes(r.verdict));
      if (!mine.length) {
        delete flat[path];
        continue;
      }
      // A list here replaces the project's entire list. A broader ask may never mask a deny from either.
      const together = rules
        ? [...mine, ...next[path].filter((/** @type {any} */ r) => order.includes(r.verdict))]
            .sort((x, y) => order.indexOf(x.verdict) - order.indexOf(y.verdict))
        : [...new Set([...mine, ...next[path]])];
      own[path] = mine.map((/** @type {any} */ item) => together.indexOf(item));
      flat[path] = together;
    } else if (path === "loop.tools") {
      const off = Object.entries(value || {}).filter(([, v]) => v === false);
      if (off.length) flat[path] = { ...(next[path] || {}), ...Object.fromEntries(off) };
      else delete flat[path];
    } else if (["skills.on", "plugins.on", "plugins.mcp", "lsp.servers"].includes(path)) {
      // Only off switches travel. In particular a disabled connector never carries a command or account.
      const off = (Array.isArray(value) ? value : []).filter((e) => e.enabled === false)
        .map((e) => path === "plugins.on" ? { id: e.id, enabled: false } : { name: e.name, enabled: false });
      if (off.length) flat[path] = off;
      else delete flat[path];
    } else if (path === "loop.permissions") {
      if (value === "auto") delete flat[path];
      else if (value === "edit" && next[path] !== "auto") delete flat[path];
      else if (next[path] === "read-only") flat[path] = "read-only";
    } else if (path === "loop.secondLook" && value === true) continue;
    else if (scopeOf(path) === "repo" || asksLess({ patch: { [path]: value } }) ||
        path === "instructions.userFiles" || path === "subagents.workspace" || path === "subagents.worktree" ||
        (path === "loop.learnedPermissions.enabled" && value === true)) delete flat[path];
  }
  for (const path of ["privacy.index", "privacy.learn"]) {
    if (!previous && current[path] === false && next[path] !== false && flat[path] !== false) {
      flat[path] = false;
      own[path] = [];
    }
  }
  const reset = Object.keys({ ...before, ...flat }).filter((path) => !isDeepStrictEqual(flat[path], before[path]));
  for (const path of reset) if (flat[path] !== undefined && valueProblems(path, flat[path]).length)
    throw refusal(409, `Cannot keep this chat's restrictions in ${path} together with the project's. Review those settings before moving.`);
  const settings = reset.length ? unflatten(flat) : undefined;
  if (chain.meta.alwaysRun?.length) reset.push("Always run");
  return { reset, settings, own, fromPermissions: current["loop.permissions"], permissions: flat["loop.permissions"] ?? next["loop.permissions"] };
}

/** @param {any} a @param {string} project */
function scopeStamp(a, project) {
  const space = a.spaceOf(project);
  const p = a.getProject(project);
  return [project, p?.cwd, p?.first_seen, p?.settings_json, space, space && space !== project ? a.getProject(space)?.settings_json : null];
}

/** @param {unknown} value */
const stamp = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Order the pair from where the chat is now to where it would go. After moving this is the reverse pair.
 * @param {any} a @param {any} cfg @param {any} chain @param {any} here @param {any} there */
function moveStamp(a, cfg, chain, here, there, undo = false) {
  // Opening the chat marks it read. The page logs the move's own toast. Both survive without expiring Undo.
  const { pageSaid, unread, ...meta } = chain.meta;
  const settings = flatten(chain.settings);
  delete settings["display.unread"];
  if (undo) {
    delete meta.learnedThrough;
    delete meta.learnedAt;
    delete meta.lastLearn;
    return [
      stamp([chain.id, chain.key, chain.project_id, chain.model, chain.turns, chain.last_at, chain.state_json, meta,
        chain.title, chain.briefing, a.rewoundOf(chain.id), a.blocksFor(chain.id)]),
      stamp([settings, harnessGlobalLayer(cfg), scopeStamp(a, here.id), scopeStamp(a, there.id)]),
      stamp([here, there].map((p) => [p.cwd, p.resolvedCwd, p.identity])),
      stamp([a.undoItems(chain.id, here.id, false), a.undoItems(chain.id, there.id, true)]),
    ].join(".");
  }
  return stamp([
    chain.id, chain.key, chain.project_id, chain.model, chain.turns, chain.last_at, chain.state_json, meta, settings,
    chain.title, chain.briefing, a.rewoundOf(chain.id), a.blocksFor(chain.id), harnessGlobalLayer(cfg),
    ...[here, there].map((place) => [
      place.cwd, place.resolvedCwd, place.identity, scopeStamp(a, place.id), a.moveItems(chain.id, place.id),
    ]),
  ]);
}

/** Each spelling of a folder may lead to a Git record and main folder on a different drive.
 * @param {any} cfg @param {ReturnType<typeof projectAt>} at @param {Set<string>} checked */
async function checkFolder(cfg, at, checked) {
  for (;;) {
    const { need } = destination(cfg, at, checked);
    if (!need) return;
    if (checked.size >= 10) throw refusal(409, "The repository changed. Preview the move again.");
    const there = await folderThere(need);
    if (there === null) throw refusal(409, `I can't reach ${need}. Its drive or share does not answer. Try again once it does.`);
    if (!there && need !== at.cwd)
      throw refusal(409, `Git points to a missing folder at ${need}. Check the repository before moving this chat.`);
    if (!there) throw refusal(409, `The project folder is missing on this machine. Check ${need}.`);
    checked.add(need);
  }
}

/** @param {any} a @param {string} project @param {string} cwd @param {import("../everything.js").Everything} everything */
function sourceAt(a, project, cwd, everything) {
  const source = projectAt(a, { project }, everything);
  if (source.absent || !isAbsolute(cwd) || projectIdOf(cwd) !== source.id)
    throw refusal(409, "The chat's working folder differs from its project. Check the folder and any linked worktree before moving it.");
  return { ...source, cwd };
}

const undoExpired = (why = "The chat has a new turn or the move is no longer current.") =>
  refusal(409, `This move can no longer be undone. ${why} Preview a new move instead.`);

/** @param {string} before @param {string} now */
function checkUndo(before, now) {
  if (before === now) return;
  const parts = before.split(".");
  const changed = now.split(".").findIndex((value, i) => value !== parts[i]);
  throw undoExpired([
    "The chat changed.", "Chat or project settings changed.", "A project folder changed.", "The chat’s memories changed.",
  ][changed]);
}

/** @param {{ memory: any, config: { get: () => any }, cwdOf: (chain: any) => string,
 *   ownChat: (id: string, why: string) => any, busyOf: (chain: any, lock: string | null) => string | null,
 *   sessionTurns?: import("../../services/session-turns.js").SessionTurns | null }} deps */
export function createProjectMove({ memory, config, cwdOf, ownChat, busyOf, sessionTurns = null }) {
  /** @param {string} id @param {any} input @param {import("../everything.js").Everything} everything */
  return async function moveProject(id, input, everything) {
    const a = memory.archive;
    const first = ownChat(id, "move a fork of it instead");
    const undoing = input?.undo != null;
    if (undoing && (input.outside != null || input.project != null || input.version != null || input.lead != null))
      throw refusal(400, "Choose either Undo or a destination for a new move.");
    if (input?.lead != null && (typeof input.lead !== "string" || !input.lead.trim() || input.outside != null))
      throw refusal(400, "Name the chat it becomes a thread of in a project, as an id.");
    const lead = typeof input?.lead === "string" ? input.lead.trim() : null;
    const previous = undoing ? a.projectMove(id) : null;
    if (undoing && (!previous || (input.undo !== previous.receipt && !(input.preview === true && input.undo === true))))
      throw undoExpired();
    const targetAt = () => previous
      ? sourceAt(a, previous.previous, previous.cwd, everything)
      : projectAt(a, input, everything);
    const checked = new Set();
    const before = targetAt();
    await checkFolder(config.get(), before, checked);
    const origin = sourceAt(a, first.project_id, cwdOf(first), everything);
    await checkFolder(config.get(), origin, checked);
    const got = input.preview !== true && sessionTurns
      ? sessionTurns.acquire(first.key, { window: MOVE_WINDOW, projectMove: true, client: "the move to another project" })
      : { ok: true, token: null };
    if (!got.ok) throw refusal(409, "Cannot move this chat while another turn or move is in progress. Try again when it finishes.");
    try {
      const chain = ownChat(id, "move a fork of it instead");
      if (chain.key !== first.key) throw refusal(409, "This chat changed. Preview the move again.");
      const meta = chain.meta;
      if (chain.kind === "team" || meta.archived || a.projectArchivedOf(id)) throw refusal(409, "This chat or project is archived.");
      if (meta.agentDevice || meta.agentLead || meta.remoteThread || meta.agentWorker || meta.copy)
        throw refusal(409, "This chat is tied to another machine or a managed copy.");
      if (meta.tree || meta.threadTree || meta.worktreeSet || meta.worktreeSetOwner || meta.moves?.length)
        throw refusal(409, "This chat is tied to its worktree. A project move leaves files and worktrees in place.");
      if (meta.routine || meta.flowBox || meta.beside || meta.ask)
        throw refusal(409, "This chat belongs to work in its original project.");
      // Its own link to the lead it is a thread of gives way where it moves to its new lead's.
      if (chain.parent_id || a.chainsChildren(id, { limit: 1 }).length ||
          a.linksFor(id).some((/** @type {any} */ link) => [THREAD_LINK, "beside", "continues"].includes(link.type) &&
            !(lead && link.type === THREAD_LINK && link.src === id)))
        throw refusal(409, "This chat is linked to a thread or another chat in this project.");
      const busy = busyOf(chain, got.token ?? null);
      if (busy) throw refusal(409, `Cannot move this chat while ${busy}.`);
      const from = chain.project_id;
      const source = sourceAt(a, from, cwdOf(chain), everything);
      const at = targetAt();
      if (source.id !== origin.id || source.cwd !== origin.cwd || at.id !== before.id || at.cwd !== before.cwd || at.absent !== before.absent)
        throw refusal(409, "The chat or destination changed. Preview the move again.");
      const here = destination(config.get(), source, checked);
      const target = destination(config.get(), at, checked);
      if (here.need || target.need) throw refusal(409, "The repository changed. Preview the move again.");
      if (target.id === from) throw refusal(409, "This chat is already in that project.");
      const leadChat = lead ? a.chainHead(lead) : null;
      if (lead) {
        if (!leadChat) throw refusal(404, "The chat it would become a thread of is gone.");
        if (leadChat.project_id !== target.id) throw refusal(409, "The chat it would become a thread of is in another project.");
        const problem = attachProblem(a, id, lead);
        if (problem) throw refusal(409, `It cannot become a thread of that chat: ${problem}.`);
      }
      const latest = a.projectMove(id);
      const inverse = !!previous?.stamp.includes(".");
      const state = moveStamp(a, config.get(), chain, here, target, inverse);
      if (previous && (previous.receipt !== latest?.receipt || target.make)) throw undoExpired();
      if (previous) checkUndo(previous.stamp, state);
      const only = previous ? new Set(previous.items) : undefined;
      const items = a.moveItems(id, from).filter((/** @type {any} */ m) => !only || only.has(m.id));
      const { reset, settings, own, fromPermissions, permissions } = settingsForMove(a, config.get(), chain, at.id, previous);
      const plan = {
        id, reset, from, fromName: source.name, fromCwd: source.cwd,
        fromResolvedCwd: here.resolvedCwd, fromPermissions, permissions,
        to: target.id, name: target.name, cwd: target.cwd, resolvedCwd: target.resolvedCwd, make: target.make, items: items.length,
        memories: items.map((/** @type {any} */ m) => ({ id: m.id, kind: m.kind, text: m.text })),
        ...(leadChat ? { lead: { id: leadChat.id, title: String(leadChat.title || leadChat.preview || "") }, leaves: a.threadsOf(id).from } : {}),
      };
      const version = stamp([plan, state, latest?.receipt]);
      if (input.preview === true) return { ...plan, version, ...(previous ? { undo: previous.receipt, originalReset: a.projectMoveSettings(id) } : {}) };
      if (!previous && input.version !== version) throw refusal(409, "Open a fresh preview before moving the chat. The chat, memories or destination may have changed.");
      const undo = previous || lead ? null : randomUUID();
      const moved = memory.moveSession(id, target.id, {
        settings, only, cwd: target.cwd, ...(lead ? { lead } : {}),
        ensure() {
          if (moveStamp(a, config.get(), a.getChain(id), here, target, inverse) !== state || a.projectMove(id)?.receipt !== latest?.receipt)
            throw refusal(409, "The chat changed. Preview the move again.");
          if (!target.make) return;
          const made = everything.ensure();
          if (made.project !== target.id || made.cwd !== target.cwd) throw refusal(409, "The No Project folder changed. Preview the move again.");
          checked.add(made.cwd);
        },
        record() {
          const original = destination(config.get(), source, checked);
          const current = destination(config.get(), targetAt(), checked);
          if (!isDeepStrictEqual(original, here) || current.need || current.make || current.cwd !== target.cwd ||
              current.resolvedCwd !== target.resolvedCwd || (target.identity && !isDeepStrictEqual(current.identity, target.identity)))
            throw refusal(409, "A project folder changed. Preview the move again.");
          if (!undo) return;
          a.keepProjectMove(id, {
            previous: from, cwd: source.cwd, receipt: undo, own, reset, items: items.map((/** @type {any} */ m) => m.id),
            stamp: moveStamp(a, config.get(), a.getChain(id), current, here, true),
          });
        },
      });
      return { ...moved, cwd: target.cwd, resolvedCwd: target.resolvedCwd, name: target.name, undo };
    } finally {
      if (got.token) sessionTurns?.release(first.key, got.token);
    }
  };
}
