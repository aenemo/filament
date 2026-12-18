// @ts-check
// A coding agent's turn a clean stop cuts goes on after the restart, whichever the stop ends first (memory's
// `cutAtStop`): the agent's process, whose exit closes the turn's record while the archive is still open, or the
// archive, closed before the exit is read. The stop waits its drain for the turn, then closes the agent (server.js
// `stop`); with the exit first, the record's close took the turn's running mark away, and its row — no reply, neither
// running nor failed — was no turn the next start went on with (resume-cut.js `stoppedTurns`): the restart dropped it.
// Through a real Filament on the fake ACP agent, stopped and started again on its data, each order forced: memory's
// close held until the turn's record has closed, or the agent's end held until memory has closed. Also here: a turn the
// agent began by itself during the drain, which the stop's note as it began could not name; and what a cut turn's message
// carried, which the agent hears once after the restart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp, FAKE_ACP_AGENT } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";
import { disposeBackgroundShells, tellLater } from "../src/adapters/tools/hands.js";
import { RESUME_LINE } from "../src/app/sessions/resume-cut.js";
import { NODE } from "./helpers/runtime.js";

/** JSON lines of a file, oldest first. @param {string} file @returns {any[]} */
const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

/**
 * A Filament whose chats run on the fake agent (Claude's adapter's marks, its prompts logged, `env` beside), stopped
 * and started again on its data folder.
 * @param {Record<string, string>} [env]
 */
async function rig(env = {}) {
  const root = mkdtempSync(join(tmpdir(), "filament-cut-exit-"));
  const projDir = join(root, "project");
  mkdirSync(projDir);
  const prompts = join(root, "prompts.jsonl");
  const configure = (/** @type {any} */ cfg) => {
    cfg.upstreams = [{ id: "claude", name: "claude", type: "acp", acp: { command: NODE, args: [FAKE_ACP_AGENT], env: { FAKE_ACP_CLAUDE: "1", FAKE_ACP_LOG: prompts, ...env }, cwdDefault: projDir, permissions: "allow-all", hints: false } }];
    cfg.routes = [{ match: "claude/*", upstream: "claude", upstreamModel: "{1}", enabled: true }];
    cfg.agentLoop = { enabled: true, permissions: "auto", roots: [root], readerModel: "" };
    cfg.memory.autopilot = { enabled: false };
    cfg.memory.engine = { ...(cfg.memory.engine || {}), autoInstall: false };
  };
  let shim = await startApp({ memory: true, keep: true, configure });
  let running = true;
  const dataDir = shim.dataDir;
  const at = (/** @type {string} */ id) => `/api/sessions/${encodeURIComponent(id)}`;
  return {
    root,
    /** The running Filament's app. @returns {any} */
    get app() {
      return shim.app;
    },
    chat: async () => {
      const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: projDir, model: "claude/haiku", preset: "plain" } });
      assert.equal(r.status, 200, await r.clone().text());
      return String((await r.json()).id);
    },
    /** A turn, once it ends. @param {string} id @param {string} content */
    send: async (id, content) => {
      const r = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content, stream: false } });
      assert.equal(r.status, 200, await r.clone().text());
    },
    /** A turn left at work in the agent: its run. @param {string} id @param {string} content */
    start: async (id, content) => {
      const r = await shim.api(`${at(id)}/turns`, { method: "POST", body: { content, stream: true, runEvents: true } });
      assert.equal(r.status, 200);
      void r.text().catch(() => {});
      await until(() => lines(prompts).some((p) => String(p.text).includes(content)) || null, "the turn at work in the agent");
      return String(r.headers.get("x-filament-request-id"));
    },
    transcript: async (/** @type {string} */ id) => /** @type {any} */ (await (await shim.api(`${at(id)}/transcript`)).json()),
    /** Whether the agent read Filament's line to go on. */
    toldToGoOn: () => lines(prompts).some((p) => String(p.text).includes(RESUME_LINE.slice(0, 60))),
    /** Memory's close held until `until` gives true. @param {() => boolean} ready @param {string} what */
    holdMemory: (ready, what) => {
      const memory = shim.app.memory;
      const shut = memory.shutdown.bind(memory);
      memory.shutdown = async () => {
        await until(() => ready() || null, what);
        return shut();
      };
    },
    /** @param {number} drainMs */
    stop: async (drainMs) => {
      await shim.stop({ drainMs });
      running = false;
    },
    /** Started again on its data: what the start went on with, by chat. */
    again: async () => {
      shim = await startApp({ memory: true, keep: true, dataDir, configure });
      running = true;
      return /** @type {any[]} */ (await shim.app.resumedAtStart).map((o) => [o.chainId, o.went]);
    },
    close: async () => {
      if (running) await shim.stop({ drainMs: 1000 });
      running = false;
      await removeDirs(dataDir, root);
    },
  };
}

/**
 * Until the turn Filament sent to go on with the chat's cut turn has ended: the chat's transcript then.
 * @param {Awaited<ReturnType<typeof rig>>} r @param {string} id
 */
const wentOnIn = (r, id) =>
  until(async () => {
    const x = await r.transcript(id);
    return (x.turns || []).some((/** @type {any} */ u) => u.resumed && u.final) ? x : null;
  }, `the turn Filament sent in ${id} to end`, { timeoutMs: 30_000 });

/**
 * A chat whose second turn waits for a gate (`~waitfor`) while Filament stops and starts again on its data, the stop
 * ending first what `first` names: the agent's process, or memory's archive. → the rig, the chat, the cut turn's record
 * as it closed, and what the start went on with.
 * @param {"exit" | "archive"} first
 */
async function cutByStop(first) {
  const r = await rig();
  try {
    const gate = join(r.root, "gate");
    const id = await r.chat();
    await r.send(id, "hello");
    const runId = await r.start(id, `build it ~waitfor ${gate}`);
    const app = r.app;
    const recordOf = () => app.usage.byId.get(runId);
    // The agent's exit is read, and the turn's record closed, before memory closes…
    if (first === "exit") r.holdMemory(() => recordOf()?.status !== "pending", "the turn's record to close as its agent exits");
    else {
      // …or memory closes before the agent ends: its end, and the turn's record's close after it, come once it has.
      /** @type {() => void} */
      let closed = () => {};
      const memoryClosed = new Promise((done) => (closed = () => done(undefined)));
      const shut = app.memory.shutdown.bind(app.memory);
      app.memory.shutdown = async () => {
        await shut();
        closed();
      };
      const end = app.acp.shutdown.bind(app.acp);
      app.acp.shutdown = () => void memoryClosed.then(end);
    }
    await r.stop(1000);
    // The cut turn's record closes with the agent's end, whichever came first: read before the next start reads the data.
    const rec = await until(() => (recordOf()?.status !== "pending" ? recordOf() : null), "the cut turn's record to close");
    // What the turn that goes on with the cut one carries again waits for no gate.
    writeFileSync(gate, "");
    return { r, id, rec, went: await r.again() };
  } catch (e) {
    await r.close();
    throw e;
  }
}

/**
 * What both orders come to: the start went on with the cut turn, its chat reads it as one the restart cut, and the turn
 * Filament sent took it up to its end.
 * @param {Awaited<ReturnType<typeof cutByStop>>} c
 */
async function wentOn(c) {
  assert.deepEqual(c.went, [[c.id, true]], "the start went on with the cut turn");
  const t = await wentOnIn(c.r, c.id);
  assert.deepEqual([t.turns.length, !!t.turns[1].final, t.turns[1].cutOff, t.turns[2].resumed], [3, false, true, true], "the second turn reads as cut by the restart");
  assert.ok(c.r.toldToGoOn(), "the agent read Filament's line to go on");
}

// (fails before: yes — the turn's row lost its running mark as the agent's exit closed its record, and nothing went on
// with it)
test("the stop ends the agent first: its exit closes the cut turn's record before memory closes, and the next start goes on with the turn", async () => {
  const c = await cutByStop("exit");
  try {
    assert.notEqual(c.rec.status, "ok");
    assert.match(String(c.rec.error), /agent process exited/, "the agent's exit ended the turn");
    await wentOn(c);
  } finally {
    await c.r.close();
  }
});

// (fails before: no — the order that went on already: the archive closed kept the mark)
test("the stop closes memory first: the agent's exit comes after, and the next start goes on with the turn", async () => {
  const c = await cutByStop("archive");
  try {
    assert.notEqual(c.rec.status, "ok");
    await wentOn(c);
  } finally {
    await c.r.close();
  }
});

// (fails before: yes — the review of t-stop-loop: the cut turn's message, which carried the command's end, stays in the
// next start's history as a turn the restart cut off, and the stop's wait for the cut turns kept the end it gave back
// too: the agent heard it twice)
test("a turn the stop cuts keeps the command's end its message carried: the agent hears it once after the restart, in the cut turn's message", async () => {
  const r = await rig();
  try {
    const gate = join(r.root, "gate");
    const id = await r.chat();
    await r.send(id, "hello");
    // A command's end waits untold, to ride the chat's next turn (wake: false, so nothing sends a turn for it).
    tellLater({ session: id, agent: null }, { id: "bg_owed", command: "make sheet", code: 0, text: "[Filament: your background command bg_owed ended (exit 0): the sheet is built]" }, { wake: false });
    await r.start(id, `check the sheet ~waitfor ${gate}`);
    assert.ok(lines(join(r.root, "prompts.jsonl")).some((p) => String(p.text).includes("the sheet is built")), "the cut turn's message carried the end");
    const given = r.app.sessions.turnsEnded();
    await r.stop(1000);
    // The next start is a new process, which holds nothing of this one's: what the cut turn gave back after the stop had
    // cleared the commands' registry would otherwise still be there for the next app in this one.
    await given;
    await disposeBackgroundShells();
    writeFileSync(gate, "");
    assert.deepEqual(await r.again(), [[id, true]], "the start went on with the cut turn");
    await wentOnIn(r, id);
    const goesOn = lines(join(r.root, "prompts.jsonl")).filter((p) => String(p.text).includes(RESUME_LINE.slice(0, 60)));
    assert.equal(goesOn.length, 1, "one turn went on");
    const said = String(goesOn[0].text);
    assert.match(said, /the sheet is built\]\ncheck the sheet/, "the cut turn's message, with the end it carried, is in the history");
    assert.equal(said.split("the sheet is built").length - 1, 1, "the end is heard once");
  } finally {
    await r.close();
  }
});

// (fails before: yes — the stop noted the chats whose turns ran as it began alone, and a turn the agent began by itself
// during the drain, no door refusing it, was noted by none: cut with the agent's exit first, nothing went on with it)
test("a turn the agent began by itself during the drain is cut by the stop as any: the next start goes on with it", async () => {
  // The agent's own cycle comes a second after its turn ends: inside the drain, which another chat's turn holds open.
  const r = await rig({ FAKE_ACP_WAKE_MS: "1000" });
  try {
    const gate = join(r.root, "gate");
    const held = await r.chat();
    await r.send(held, "hello");
    await r.start(held, `build it ~waitfor ${gate}`);
    const own = await r.chat();
    // `~wake-stuck`: the turn launches a task in the background and ends; the cycle its end begins reads a file and is
    // heard from no more.
    await r.send(own, "~wake-stuck please");
    const app = r.app;
    // The agents' exits are read, and every turn's record closed, before memory closes.
    r.holdMemory(() => app.sessions.running().length === 0, "the cut turns' records to close as their agent exits");
    // No turn runs in it as the stop begins: the stop's note then names it not.
    await until(() => !app.sessions.running().includes(own) || null, "its turn to let go of the chat");
    const stopped = r.stop(6000);
    await until(() => app.sessions.running().includes(own) || null, "the agent's own turn, begun during the drain", { timeoutMs: 5000 });
    await stopped;
    writeFileSync(gate, "");
    const went = await r.again();
    assert.deepEqual(went.filter(([c]) => c === own), [[own, true]], "the start went on with the turn the agent began by itself");
    assert.deepEqual(went.filter(([c]) => c === held), [[held, true]]);
    // (The turn that went on read the chat's first words again, so its agent may begin a cycle of its own after it.)
    const t = await wentOnIn(r, own);
    assert.deepEqual([t.turns[1].cutOff, t.turns[2].resumed], [true, true], "its own turn reads as cut by the restart");
  } finally {
    await r.close();
  }
});
