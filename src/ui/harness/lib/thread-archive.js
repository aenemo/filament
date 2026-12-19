// @ts-check
// The words of archiving a chat whose agent started threads (the owner's design of 11-30, "Left bar, limits and
// threads", screen 8: "Archive Ship remote access v2? Its 3 threads are archived with it. Their branches are kept;
// thread/owner-gate has 2 commits not on main." — Only this chat, Archive all 4), and of what became of the folders
// after (the owner's answer of 12-02: an archived thread's folder is put away, its branch kept; one with uncommitted
// changes is kept), and of the threads that came back with a chat brought back. Read from the server's plan
// (app/thread-archive.js `plan`) and its answers; no DOM.

/**
 * What archiving does to a chat's folder, as the server says it.
 * @typedef {{ away: true } | { away: false, why: string, uncommitted: boolean }} FolderFate
 */
/**
 * One chat of the plan: its name, the branch it works on where that is its own, how far that is ahead of its base, and
 * what archiving does to its folder (null: none of Filament's to put away).
 * @typedef {{ id: string, title: string, branch: string | null, base: string | null, ahead: number | null, folder: FolderFate | null }} PlanRow
 */

/** @param {number} n @param {string} one */
const many = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** Names in a sentence: "a", "a and b", "a, b and c". @param {string[]} list */
const listed = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

/**
 * Why a chat's folder stays, beside it: one with uncommitted changes says so in the owner's words; any other reason in
 * its own. "" for one that goes, or none of Filament's.
 * @param {{ title: string, branch: string | null, folder: FolderFate | null }} row
 */
export function folderKeptWords(row) {
  const f = row.folder;
  if (!f || f.away) return "";
  const who = row.branch || `“${row.title || "an untitled chat"}”`;
  return f.uncommitted ? `${who} has uncommitted changes: its folder is kept` : `${who}'s folder is kept: ${f.why}`;
}

/**
 * The dialog that asks before a chat with threads is archived: its title, its words, a line for each folder that would
 * stay — the chat's own and its threads' —, and its two choices. Only the branches with commits not on their base are
 * named; with none, the words end at "Their branches are kept.", and with no thread on a branch of its own, before it.
 * Null for a chat with no thread to ask about, which archives at once, with no dialog.
 * @param {string} name  the chat's, as the left bar names it
 * @param {{ lead: PlanRow, threads: PlanRow[] }} plan
 * @returns {{ title: string, text: string, kept: string[], only: string, all: string } | null}
 */
export function archiveAsk(name, plan) {
  const threads = plan?.threads || [];
  const n = threads.length;
  if (!n) return null;
  const goes = n === 1 ? "Its thread is archived with it." : `Its ${n} threads are archived with it.`;
  const ahead = threads.filter((t) => t.branch && t.base && Number(t.ahead) > 0).map((t) => `${t.branch} has ${many(Number(t.ahead), "commit")} not on ${t.base}`);
  const kept = !threads.some((t) => t.branch) ? "" : ` ${n === 1 ? "Its branch is kept" : "Their branches are kept"}${ahead.length ? `; ${listed(ahead)}` : ""}.`;
  return {
    title: `Archive ${name || "this chat"}?`,
    text: `${goes}${kept}`,
    kept: [plan.lead, ...threads].map(folderKeptWords).filter(Boolean),
    only: "Only this chat",
    all: `Archive all ${n + 1}`,
  };
}

/**
 * What the toast says once a chat is archived: that the archive keeps it — or how many went, with its threads —, and
 * each folder that stayed, as the dialog said it; or that it was archived already (`already`), and which of its
 * threads went now.
 * @param {{ archived: string[], folders: ({ id: string, branch: string } & FolderFate)[], already?: boolean }} done  the
 *   server's answer
 * @param {{ lead: PlanRow, threads: PlanRow[] } | null} [plan]  the plan it was asked with, which names each chat
 */
export function archivedWords(done, plan = null) {
  const n = done?.archived?.length || 0;
  const head = done?.already
    ? `This chat was archived already${n ? `, and ${n === 1 ? "its thread is" : `${n} of its threads are`} archived now` : ""}. Unarchive brings it back`
    : n > 1 ? `${n} chats archived. The archive keeps them` : "Chat archived. The archive keeps it";
  const rows = new Map([...(plan ? [plan.lead, ...plan.threads] : [])].map((r) => [r.id, r]));
  const kept = (done?.folders || []).map((f) => folderKeptWords({ title: rows.get(f.id)?.title || "", branch: f.branch || null, folder: f })).filter(Boolean);
  return [head, ...kept].join(". ");
}

/**
 * What the page says once a chat is brought back with the threads its Archive all archived with it (the server's
 * `threadsBack`): "<name> and its 2 threads are back"; and where git did not make a folder archiving put away again
 * (the server's `foldersNotMade`), each by its name and branch with git's words — back all the same, a message there
 * trying again. Null where no thread came back with it and every folder was made.
 * @param {string} name  the chat's, as the page names it @param {number} n  how many threads came back with it
 * @param {{ folder: string, branch: string, error: string }[]} [notMade]
 */
export function threadsBackWords(name, n, notMade = []) {
  const head = n > 0 ? `${name || "This chat"} and its ${n === 1 ? "thread" : `${n} threads`} are back` : `${name || "This chat"} is back`;
  if (!notMade.length) return n > 0 ? head : null;
  const which = notMade.map((f) => `${String(f.folder).split(/[\\/]/).pop()} on ${f.branch} (${f.error})`).join("; ");
  return `${head}, but git did not make ${notMade.length === 1 ? "a folder" : `${notMade.length} folders`} again — ${which}: a message there tries again`;
}

/**
 * What the page says once a chat is unarchived (Settings › Archived, the chat's header menu), from the settings
 * PATCH's answer: who came back with it, and that the sidebar lists it again.
 * @param {string} name  the chat's, as the page names it @param {any} r  the answer
 */
export function unarchivedWords(name, r) {
  const n = Array.isArray(r?.threadsBack) ? r.threadsBack.length : 0;
  const back = threadsBackWords(name, n, Array.isArray(r?.foldersNotMade) ? r.foldersNotMade : []);
  return back ? `${back} — the sidebar lists ${n ? "them" : "it"} again` : "chat unarchived — the sidebar lists it again";
}
