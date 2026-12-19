// @ts-check
// `filament threads` (the owner's of 12-02: everything new in Filament is reached from the CLI too): a chat's threads and
// its lead, a thread started as its agent's thread tool starts one — held to the tool's checks, the person's yes for a
// folder not the chat's own on the command line —, the chat's letters with its threads; and `filament chat` on a
// thread's stand-in for its chat on another machine says so, never "busy".
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PassThrough, Readable } from "node:stream";
import { EXIT } from "../src/cli/client.js";
import { runCli } from "../src/cli/main.js";
import { runThreads } from "../src/cli/thread-tools.js";
import { PRESS_HEADER, PRESS_REFUSED, setPressKey } from "../src/http/guards.js";
import { anthropicReply, startApp, fakeUpstream } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

const FAKE_ACP = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "fake-acp-agent.mjs");
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV, windowsHide: true }).trim();

describe("filament threads, against a running Filament", () => {
  /** @type {string} */
  let root;
  /** @type {string} */
  let repo;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** Where the coding agent logs the prompts it is sent. @type {string} */
  let claudeLog;
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-cli-threads-"));
    repo = join(root, "repo");
    git(root, ["init", "-q", "-b", "main", repo]);
    writeFileSync(join(repo, "a.txt"), "one\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "init"]);
    up = await fakeUpstream((/** @type {any} */ call) => (call.kind === "anthropic" ? anthropicReply(call.body?.tools?.length ? "Done." : "A title", { model: "brain-model" }) : undefined));
    claudeLog = join(root, "claude-prompts.jsonl");
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          // A coding agent in Claude Code's shape (fixtures/fake-acp-agent.mjs), which logs each prompt it is sent.
          { id: "claude", name: "claude", type: "acp", acp: { command: NODE, args: [FAKE_ACP], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_LOG: claudeLog }, permissions: "allow-all", hints: false } },
        ];
        cfg.routes = [
          { match: "brain-model", upstream: "m", upstreamModel: "brain-model", enabled: true },
          { match: "claude/*", upstream: "claude", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [root], readerModel: "" };
      },
    });
  });
  after(async () => {
    await shim.stop();
    await up.close();
    await removeDirs(root);
  });

  /** A command as an agent runs it: no terminal. @param {string[]} argv */
  const run = async (argv) => {
    /** @type {{ out: string[], err: string[] }} */
    const said = { out: [], err: [] };
    const term = /** @type {any} */ ({ input: Readable.from([]), output: new PassThrough(), tty: false });
    const code = await runCli(argv, { dataDir: shim.dataDir, term, out: (s) => said.out.push(s), err: (s) => said.err.push(s), write: () => {} });
    return { code, ...said, text: [...said.out, ...said.err].join("\n") };
  };
  /** @returns {any} */
  const app = () => /** @type {any} */ (shim.app);
  /** A chat of its own in the repository's folder. @param {string} title @param {any} [settings] */
  const chat = (title, settings) => String(app().sessions.create({ cwd: repo, model: "brain-model", title, preset: "plain", ...(settings ? { settings } : {}) }).id);
  /** The threads a chat's agent started. @param {string} id @returns {string[]} */
  const threadsOf = (id) => app().memory.archive.threadsOf(id).started.map(String);
  /** A chat at rest: no turn of it runs. @param {string} id */
  const rests = (id) => until(() => !app().sessions.live(id), `chat ${id} at rest`, { timeoutMs: 20_000 });

  // (fails before: yes — no command started a thread or listed a chat's threads: what the thread tool does had no way in
  // from the command line)
  test("a thread started as its agent's tool starts one, on its own branch; the lead lists it, and it names its lead", async () => {
    const lead = chat("Lead");
    const none = await run(["threads", lead]);
    assert.equal(none.code, 0, none.text);
    assert.equal(none.text, `Chat "Lead" (${lead}): no threads. filament threads start ${lead} --brief <words> starts one.`);
    const said = await run(["threads", "start", lead, "--brief", "Review each diff I send you.", "--title", "Advisor"]);
    assert.equal(said.code, 0, said.text);
    const [t] = threadsOf(lead);
    assert.ok(t, "linked to its lead");
    assert.match(said.text, new RegExp(`^Started the thread "Advisor" \\(${t}\\) on \\S*brain-model in .+, on its own branch thread/advisor made from this folder's last commit: it reads its brief now\\. filament threads ${lead} lists it; filament chat --chat ${t} writes in it\\.$`));
    await rests(t);
    const listed = await run(["threads", lead]);
    assert.equal(listed.text, `Chat "Lead" (${lead}): 1 thread\n- ${t}  Advisor  rests · branch thread/advisor`);
    const json = JSON.parse((await run(["threads", "list", lead, "--json"])).out.join("\n"));
    assert.deepEqual(json, { id: lead, title: "Lead", lead: null, threads: [{ id: t, title: "Advisor", state: "rests", branch: "thread/advisor", archived: false }] });
    assert.equal((await run(["threads", t])).text, `Chat "Advisor" (${t}), a thread of "Lead" (${lead}): no threads. filament threads start ${t} --brief <words> starts one.`);
  });

  // (fails before: yes — the plan's p9: the command line had no way to start a thread an orchestrator leads, as the
  // thread tool's `as` does)
  test("--as starts a thread an orchestrator leads, on the model the chat runs on", async () => {
    const lead = chat("Hunt lead");
    const said = await run(["threads", "start", lead, "--brief", "Hunt bugs in the parser.", "--title", "Parser hunt", "--as", "bughunter"]);
    assert.equal(said.code, 0, said.text);
    const [t] = threadsOf(lead);
    assert.ok(t, "linked to its lead");
    assert.match(said.text, new RegExp(`^Started the thread "Parser hunt" \\(${t}\\) as Bug Hunter \\(@bughunter\\) on \\S*brain-model`));
    const settings = /** @type {any} */ (await (await shim.api(`/api/sessions/${t}/settings`)).json());
    assert.equal(settings.flat["model.meta"], "bughunter");
    await rests(t);
    const nobody = await run(["threads", "start", lead, "--brief", "x", "--as", "nobody"]);
    assert.equal(nobody.code, EXIT.failed, nobody.text);
    assert.match(nobody.text, /no orchestrator or agent is called "nobody"/);
  });

  // (fails before: yes — as above)
  test("a new project folder waits on --yes, nothing started meanwhile; the chat's switch for the tool holds; a brief is needed", async () => {
    const lead = chat("Site lead");
    const fresh = join(root, "site");
    const asked = await run(["threads", "start", lead, "--brief", "Build the site.", "--folder", fresh]);
    assert.equal(asked.code, EXIT.usage, asked.text);
    assert.equal(asked.text, `filament threads: A new project folder, ${fresh}, takes your yes: run it again with --yes to start the thread there. While the desktop app runs on this computer, a yes for it goes on the person's press alone: ask for the thread in the chat, whose card asks them, or start it from a device paired with full control.`);
    assert.deepEqual(threadsOf(lead), []);
    assert.equal(existsSync(fresh), false);
    const yes = await run(["threads", "start", lead, "--brief", "Build the site.", "--folder", fresh, "--yes"]);
    assert.equal(yes.code, 0, yes.text);
    assert.match(yes.text, /, a new project the person allowed: it reads its brief now\./);
    assert.equal(existsSync(fresh), true);
    const off = chat("Off", { loop: { tools: { thread: false } } });
    const refused = await run(["threads", "start", off, "--brief", "x"]);
    assert.equal(refused.code, EXIT.failed, refused.text);
    assert.match(refused.text, /the thread tool is switched off for this chat \(its Tools\): switch it on to start one \(HTTP 403\)/);
    const bare = await run(["threads", "start", lead]);
    assert.equal(bare.code, EXIT.usage);
    assert.match(bare.text, /--brief takes the thread's first message/);
  });

  // (fails before: yes — every refusal of a start was answered 409, which the command line reads as a busy chat: exit 5,
  // which a script waits on and tries again; a thread's stand-in started threads here; --yes made a folder for a chat
  // that may only read, and a chat in Full access waited on it, where its agent's tool starts one there unasked)
  test("a refused start ends with exit 1 in its words, never as a busy chat; --yes is judged by the chat's mode as its agent's write there would be", async () => {
    const lead = chat("Strict");
    const bogus = await run(["threads", "start", lead, "--brief", "x", "--effort", "bogus"]);
    assert.equal(bogus.code, EXIT.failed, bogus.text);
    assert.match(bogus.text, /effort is one of .+ \(HTTP 400\)/);
    const standIn = chat("Far lead");
    app().memory.archive.mergeMeta(standIn, { remoteThread: { machine: { id: "m1", name: "Box" }, chat: "c9" } });
    const far = await run(["threads", "start", standIn, "--brief", "x"]);
    assert.equal(far.code, EXIT.failed, far.text);
    assert.match(far.text, /this thread runs on Box, and starts its threads there: write in it there, or send it a letter with the envelope tool \(HTTP 403\)/);
    assert.deepEqual(threadsOf(standIn), []);
    // Read only refuses a write there: refused, whether or not the person said yes, and nothing made.
    const reader = chat("Reader", { loop: { permissions: "read-only" } });
    const shut = join(root, "shut");
    for (const yes of [[], ["--yes"]]) {
      const said = await run(["threads", "start", reader, "--brief", "x", "--folder", shut, ...yes]);
      assert.equal(said.code, EXIT.failed, said.text);
      assert.ok(said.text.includes(`the thread did not start in ${shut}: this chat's mode or one of its rules refuses a write there (HTTP 403)`), said.text);
    }
    assert.equal(existsSync(shut), false);
    assert.deepEqual(threadsOf(reader), []);
    // Full access starts it unasked, as its agent's tool does.
    const full = chat("Full", { loop: { permissions: "auto" } });
    const open = join(root, "open");
    const went = await run(["threads", "start", full, "--brief", "x", "--folder", open]);
    assert.equal(went.code, 0, went.text);
    assert.match(went.text, /, a new project made unasked as this chat's mode lets it: it reads its brief now\./);
    assert.equal(existsSync(open), true);
  });

  // (fails before: yes — press.js asked the app's key of `copy` alone: a program here without it, an agent's shell among
  // them, answered a new folder's card with `yes`, and a thread started in the folder it made)
  test("while the desktop app holds its key, --yes is the person's press: a program here without it starts nothing and makes no folder; the app's page with it starts the thread", async () => {
    const key = randomBytes(32).toString("base64url");
    setPressKey(key);
    try {
      const lead = chat("Pressed");
      const fresh = join(root, "pressed");
      const said = await run(["threads", "start", lead, "--brief", "Build it.", "--folder", fresh, "--yes"]);
      assert.equal(said.code, EXIT.failed, said.text);
      assert.ok(said.text.includes(`${PRESS_REFUSED} (HTTP 403)`), said.text);
      /** The start as a client sends it, with these headers. @param {Record<string, string>} headers */
      const post = (headers) => fetch(`${shim.url}/api/sessions/${lead}/threads`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ brief: "Build it.", folder: fresh, yes: true }) });
      const bare = await post({});
      assert.deepEqual([bare.status, (await bare.json()).press], [403, true], "refused at the gate, as the key's");
      assert.equal(existsSync(fresh), false, "no folder made");
      assert.deepEqual(threadsOf(lead), [], "no thread started");
      const pressed = await post({ [PRESS_HEADER]: key });
      assert.equal(pressed.status, 200, await pressed.clone().text());
      assert.match(String((await pressed.json()).text), /, a new project the person allowed$/);
      assert.equal(existsSync(fresh), true);
      assert.equal(threadsOf(lead).length, 1);
    } finally {
      setPressKey("");
    }
  });

  // (fails before: yes — x101: a thread started from the command line counted on its lead and linked to it, but its lead's
  // agent never heard of it, so it could not write it or wait on it knowingly)
  test("the lead's agent is told of a thread started for it from the command line, once, with its next turn", async () => {
    const lead = chat("Told");
    const said = await run(["threads", "start", lead, "--brief", "Watch the build.", "--title", "Watcher"]);
    assert.equal(said.code, 0, said.text);
    const [t] = threadsOf(lead);
    await rests(t);
    const line = `[Filament: a thread of this chat was started from Filament's command line (\`filament threads start\`), not with your thread tool. Started the thread "Watcher" (${t}) on `;
    /** The messages the lead's turn on these words sent its model. @param {string} words @returns {any[]} */
    const sentWith = (words) => {
      const call = up.received.findLast((c) => c.kind === "anthropic" && c.body?.tools?.length && JSON.stringify(c.body.messages.at(-1)).includes(words));
      assert.ok(call, `a turn sent ${words}`);
      return call.body.messages;
    };
    /** How often the line stands in what was sent. @param {any[]} messages */
    const times = (messages) => JSON.stringify(messages).split(JSON.stringify(line).slice(1, -1)).length - 1;
    assert.equal((await run(["chat", "--chat", lead, "First word."])).code, 0);
    const first = sentWith("First word.");
    assert.equal(times(first), 1, "told with the next turn");
    assert.ok(JSON.stringify(first.at(-1)).includes(`Write it with Filament's envelope tool, to: \\"${t}\\". Nothing comes back by itself`), "how to reach it");
    assert.equal((await run(["chat", "--chat", lead, "Second word."])).code, 0);
    const second = sentWith("Second word.");
    assert.equal(times(second.slice(-1)), 0, "not again");
    assert.equal(times(second), 1, "the first turn's history keeps it once");
  });

  // (fails before: yes — as above, for a coding agent's lead: what is new in Filament reaches every agent it drives, the
  // owner's rule of 12-02)
  test("a coding agent's lead is told of it too, once, in the prompt of its next turn", async () => {
    const lead = String(app().sessions.create({ cwd: repo, model: "claude/haiku", title: "Coder", preset: "plain" }).id);
    const said = await run(["threads", "start", lead, "--brief", "Watch the tests.", "--title", "Tester"]);
    assert.equal(said.code, 0, said.text);
    const [t] = threadsOf(lead);
    await rests(t);
    const line = `[Filament: a thread of this chat was started from Filament's command line (\`filament threads start\`), not with your thread tool. Started the thread "Tester" (${t}) on `;
    /** The prompts the agent was sent that hold these words. @param {string} words @returns {string[]} */
    const promptsWith = (words) => readFileSync(claudeLog, "utf8").trim().split("\n").map((l) => String(JSON.parse(l).prompt)).filter((p) => p.includes(words));
    assert.equal((await run(["chat", "--chat", lead, "First word."])).code, 0);
    const told = promptsWith("First word.").filter((p) => p.includes(line));
    assert.equal(told.length, 1, "told with the next turn's prompt");
    assert.equal(told[0].split(line).length - 1, 1, "once");
    assert.equal((await run(["chat", "--chat", lead, "Second word."])).code, 0);
    assert.ok(promptsWith("Second word.").length >= 1, "the second turn was sent");
    assert.deepEqual(promptsWith("Second word.").filter((p) => p.includes(line)), [], "not again");
  });

  /** The words of a thread's note of its lead, as core/threads.js says it. @param {string} lead @param {string} title */
  const leadLine = (lead, title) =>
    `[Filament: the person made this chat a thread of the chat "${title}" (${lead}). The two chats are linked: write that chat with Filament's envelope tool (to: "${lead}"), no tag needed, and it may write you.]`;
  /**
   * How often words stand in the message a loop turn on `words` sent its model, and in all it sent.
   * @param {string} words @param {string} line @returns {number[]}
   */
  const told = (words, line) => {
    const call = up.received.findLast((c) => c.kind === "anthropic" && c.body?.tools?.length && JSON.stringify(c.body.messages.at(-1)).includes(words));
    assert.ok(call, `a turn sent ${words}`);
    const quoted = JSON.stringify(line).slice(1, -1);
    return [JSON.stringify(call.body.messages.at(-1)).split(quoted).length - 1, JSON.stringify(call.body.messages).split(quoted).length - 1];
  };

  // (fails before: yes — the owner's of 12-19, "as a user i can do it myself": only an agent's thread tool, or the command
  // line in its name, started a thread, with a brief; the person had no thread of their own to write the first message in)
  test("threads new: an empty thread in its lead's own folder on its model, told whose it is with its first message; its lead told only with --tell", async () => {
    const lead = chat("By hand");
    const quiet = await run(["threads", "new", lead]);
    assert.equal(quiet.code, 0, quiet.text);
    const [q] = threadsOf(lead);
    /** Where a chat works and on what. @param {string} id */
    const facts = (id) => {
      const i = app().sessions.launchInfo(id);
      return [i.cwd, i.full || i.model];
    };
    assert.deepEqual(facts(q), facts(lead), "its lead's folder and model");
    assert.equal(quiet.text, `Thread ${q} of chat ${lead} started, empty, in ${facts(lead)[0]} on ${facts(lead)[1]}: filament chat --chat ${q} writes its first message.`);
    assert.equal(app().memory.archive.metaOf(q, ["autoTitle"])?.autoTitle, true, "named by its first message, as a new chat is");
    assert.equal(Number(app().memory.archive.newestTurnN(q)) || 0, 0, "no turn: its first message is the person's");
    const said = await run(["threads", "new", lead, "--title", "Hand made", "--tell", "--json"]);
    assert.equal(said.code, 0, said.text);
    const done = JSON.parse(said.out.join("\n"));
    const t = done.thread.id;
    assert.deepEqual([done.ok, done.told, done.thread.title, threadsOf(lead).toSorted()], [true, true, "Hand made", [q, t].toSorted()]);
    // Its first message carries whose thread it is, once.
    assert.equal((await run(["chat", "--chat", t, "Begin here."])).code, 0);
    assert.deepEqual(told("Begin here.", leadLine(lead, "By hand")), [1, 1]);
    // Its lead hears of it with its next message, with --tell alone.
    const made = `[Filament: the person started a thread of this chat, "Hand made" (${t}), in this chat's folder; its first message is theirs to write.`;
    assert.equal((await run(["chat", "--chat", lead, "Next."])).code, 0);
    assert.deepEqual(told("Next.", made), [1, 1]);
    assert.deepEqual(told("Next.", `(${q})`), [0, 0], "the quiet one is not said");
    // Threads go two levels deep: a thread of a thread starts none, by hand either.
    const deep = await run(["threads", "new", t]);
    assert.equal(deep.code, 0, deep.text);
    const [d] = threadsOf(t);
    const deeper = await run(["threads", "new", d]);
    assert.notEqual(deeper.code, 0);
    assert.match(deeper.text, /threads go 2 levels deep, and this chat is a thread at the deepest/);
  });

  // (fails before: yes — as above, for a coding agent: what is new in Filament reaches every agent it drives)
  test("a coding agent's thread made by hand is told whose it is in its first prompt, and its lead of it with --tell", async () => {
    const lead = String(app().sessions.create({ cwd: repo, model: "claude/haiku", title: "Coder hand", preset: "plain" }).id);
    const said = await run(["threads", "new", lead, "--tell"]);
    assert.equal(said.code, 0, said.text);
    const [t] = threadsOf(lead);
    /** The prompts the agent was sent that hold these words. @param {string} words @returns {string[]} */
    const promptsWith = (words) => readFileSync(claudeLog, "utf8").trim().split("\n").map((l) => String(JSON.parse(l).prompt)).filter((x) => x.includes(words));
    assert.equal((await run(["chat", "--chat", t, "Begin by hand."])).code, 0);
    assert.equal(promptsWith("Begin by hand.").filter((x) => x.includes(leadLine(lead, "Coder hand"))).length, 1);
    assert.equal((await run(["chat", "--chat", lead, "Lead word."])).code, 0);
    assert.equal(promptsWith("Lead word.").filter((x) => x.includes(`started a thread of this chat (${t}), in this chat's folder`)).length, 1);
  });

  // (fails before: yes — the owner's of 12-19, "drag another threads into any other thread which will just make it a
  // child of that thread": no chat became another's thread once made)
  test("a chat made a thread of another is told whose with its next message", async () => {
    const lead = chat("Drop target");
    const other = chat("Dropped");
    const done = await run(["chats", "attach", other, "--to", lead]);
    assert.equal(done.code, 0, done.text);
    assert.deepEqual(threadsOf(lead), [other]);
    assert.equal((await run(["chat", "--chat", other, "Carry on there."])).code, 0);
    assert.deepEqual(told("Carry on there.", leadLine(lead, "Drop target")), [1, 1]);
  });

  // (fails before: yes — as above)
  test("the letters between a chat and its threads, each with whom and which way", async () => {
    const lead = chat("Writer");
    assert.equal((await run(["threads", "start", lead, "--brief", "Say when done.", "--title", "Helper"])).code, 0);
    const [t] = threadsOf(lead);
    await rests(t);
    const sent = app().letters.send(t, { to: lead, subject: "Done", text: "All reviewed.\nMore below." });
    assert.ok(sent.ok, sent.text);
    const said = await run(["threads", "letters", lead]);
    assert.equal(said.code, 0, said.text);
    assert.match(said.text, new RegExp(`^\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d  from "Helper" \\(${t}\\)  Done: All reviewed\\.$`));
    assert.equal((await run(["threads", "letters", chat("Quiet")])).text.endsWith("has no letters with its threads or its lead."), true);
  });

  // (fails before: yes — a stand-in's refusal read as a busy chat: exit 5, which a script waits on and tries again)
  test("filament chat on a thread's stand-in for its chat on another machine says where it runs, and is no busy chat", async () => {
    const standIn = chat("Far");
    app().memory.archive.mergeMeta(standIn, { remoteThread: { machine: { id: "m1", name: "Box" }, chat: "c9" } });
    const said = await run(["chat", "--chat", standIn, "hello"]);
    assert.equal(said.code, EXIT.failed, said.text);
    assert.match(said.text, /this thread runs on Box: write in it there, or send it a letter with the envelope tool \(HTTP 409\)/);
  });

  // (fails before: yes — rt3a: no command brought a thread on another machine's work back)
  test("filament threads back: a chat that is no thread on another machine is told so, one that keeps no branch here is refused in its words, neither as a busy chat; its thread is needed", async () => {
    const here = chat("Here");
    const none = await run(["threads", "back", here]);
    assert.equal(none.code, EXIT.usage, none.text);
    assert.match(none.text, new RegExp(`Chat ${here} is no thread on another machine: what it changes is in its own folder here\\. filament threads <lead> marks one "on <machine>"\\.$`));
    const standIn = chat("Far work");
    app().memory.archive.mergeMeta(standIn, { remoteThread: { machine: { id: "m1", name: "Box" }, chat: "c9" } });
    const kept = await run(["threads", "back", standIn]);
    assert.equal(kept.code, EXIT.failed, kept.text);
    assert.match(kept.text, new RegExp(`Thread ${standIn}'s work did not come back: it keeps no branch here: what it changes stays on its machine\\.$`));
    const bare = await run(["threads", "back"]);
    assert.equal(bare.code, EXIT.usage, bare.text);
  });
});

test("threads back identifies each workspace branch tip even when nothing moved", async () => {
  const tips = [{ prefix: "game", tip: "1".repeat(40) }, { prefix: "pkg/tools", tip: "2".repeat(40) }];
  for (const moved of [true, false]) {
    const client = { post: async () => ({ moved, branch: "thread/game", tip: tips[0].tip, tips }) };
    const out = await runThreads(client, { words: ["back", "st1"] });
    const line = out.lines.join(" ");
    assert.match(line, /thread\/game/);
    assert.match(line, /game[ @]+1111111111/);
    assert.match(line, /pkg\/tools[ @]+2222222222/);
  }
});

// An interrupted workspace return can resume before the next turn.
test("threads back explains a retry without requiring another turn", async () => {
  const client = { post: async () => Promise.reject({ body: { again: true, error: "Bring back stopped at ui." } }) };
  await assert.rejects(runThreads(client, { words: ["back", "st1"] }), (/** @type {any} */ e) =>
    e.code === EXIT.busy && e.message.includes("stopped at ui. Filament retries pending work when the thread is idle."));
});

// (fails before: yes — rt5's second read: a bring back waited for past its time exited 1, not the 5 a script tries again on)
test("filament threads back that waits past its time says so, as busy", async () => {
  const client = { post: async () => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")) };
  await assert.rejects(runThreads(client, { words: ["back", "st1"] }), (/** @type {any} */ e) => e.code === EXIT.busy && /^Thread st1's work is still coming back after 65 minutes, or waits behind a bring back under way: try again later\.$/.test(e.message));
});

test("threads view reads a page through the starter and only explicit commands change a view", async () => {
  const row = { id: "cab24f76-9c92-4f13-9821-3fa146a69555", name: "Laptop", viewer: "viewer-id", via: "desk-id",
    from: "Desktop", chat: "build123", title: "Build", state: "pending", expiresAt: 300000 };
  const page = { state: "watching", turns: [{ n: 2, user: "Build", answer: "\x1b[34mDone", truncated: true }], older: 2, leftMs: 60000, goesOn: true };
  /** @type {any[]} */
  const calls = [];
  const client = {
    get: async (/** @type {string} */ url) => {
      calls.push(["GET", url]);
      return url === "/thread-views" ? { views: [row] } : page;
    },
    post: async (/** @type {string} */ url, /** @type {any} */ body) => {
      calls.push(["POST", url, body]);
      return url.endsWith("/thread-view") ? { state: "pending" } : { ok: true };
    },
    del: async (/** @type {string} */ url) => { calls.push(["DELETE", url]); return { ok: true }; },
  };
  const run = (/** @type {string[]} */ words, flags = {}) => runThreads(client, { words, flags });
  for (const before of [true, "0", "-1", "2.5", "2&more", "9007199254740993"])
    await assert.rejects(run(["view", "desk1234"], { before }), { code: EXIT.usage });
  await assert.rejects(run(["request-view", "desk1234"], { before: "2" }), { code: EXIT.usage });
  await assert.rejects(run(["allow-view"]), { code: EXIT.usage });
  assert.deepEqual(calls, []);
  assert.match((await run(["request-view", "desk1234"])).lines.join(" "), /pending/i);
  assert.match((await run(["views"])).lines.join(" "), /Laptop.*viewer-id.*Desktop.*desk-id/);
  await run(["allow-view", row.id]);
  const answer = await run(["view", "desk1234"], { before: "3" });
  assert.deepEqual(answer.json, page);
  assert.match(answer.lines.join(" "), /Read only.*working.*Build.*Done.*shortened.*--before 2/);
  assert.ok(!answer.lines.join(" ").includes("\x1b"));
  await run(["end-view", row.id]);
  assert.deepEqual(calls, [
    ["POST", "/sessions/desk1234/thread-view", {}], ["GET", "/thread-views"], ["POST", "/thread-views/" + row.id, {}],
    ["GET", "/sessions/desk1234/thread-view?before=3"], ["DELETE", "/thread-views/" + row.id],
  ]);
});
