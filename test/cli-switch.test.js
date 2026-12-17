// @ts-check
// `filament set` on a chat whose turn runs (the owner's of 12-05: "i should be able to switch models and efforts in a
// running turn"): a change of its model or effort is a switch the running turn may follow. Without --now the turn goes
// on on what it runs on, and the command says how --now would switch it; with --now it answers the switch as the page's
// card answers it, step, and with --carry says what a move to another engine carries.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { EXIT } from "../src/cli/client.js";
import { runCli } from "../src/cli/main.js";
import { runSet } from "../src/cli/set.js";
import { codexSpeedWords } from "../src/app/sessions/switch-runs-on.js";
import { sessionRoutes } from "../src/http/admin/sessions.js";
import { createRouter } from "../src/http/router.js";
import { startApp, fakeUpstream, anthropicReply, FAKE_ACP_AGENT, TEST_ENVIRONMENT } from "./helpers/app.js";
import { removeDirs, until } from "./helpers/wait.js";

// (fails before: yes — the status line lost an inherited downgrade and promised a worker's next choice)
test("a paired worker reports the inherited speed it could not use and its own default", () => {
  const line = codexSpeedWords({ worker: true, choice: "inherit", offer: { supported: true, fast: false },
    last: { choice: "standard", inherited: "fast", thread: null, served: null } });
  assert.match(line, /worker.*default.*Inherit/i);
  assert.match(line, /Inherited Fast unavailable.*Standard requested.*unconfirmed/);
  assert.doesNotMatch(line, /from next turn/);
});

describe("filament set while a chat's turn runs", () => {
  /** @type {string} */
  let root;
  /** @type {Awaited<ReturnType<typeof fakeUpstream>>} */
  let up;
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  /** What brain-model's first request of a turn waits for. @type {Promise<void>} */
  let hold = Promise.resolve();
  /** Requests waiting at `hold` now. */
  let held = 0;
  before(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "filament-cli-switch-")));
    writeFileSync(join(root, "a.txt"), "A-TEXT");
    up = await fakeUpstream(async (/** @type {any} */ call) => {
      const b = call.body;
      if (call.kind !== "anthropic") return undefined;
      if (!(b.tools || []).length) return anthropicReply("A title", { model: b.model });
      // A turn's first request, no result in it yet: held, then a read.
      if (!JSON.stringify(b.messages || []).includes('"tool_result"')) {
        held++;
        await hold.finally(() => held--);
        return anthropicReply("", { model: b.model, stop: "tool_use", blocks: [{ type: "tool_use", id: "r1", name: "read", input: { path: "a.txt" } }] });
      }
      return anthropicReply("done", { model: b.model });
    });
    shim = await startApp({
      memory: true,
      environment: TEST_ENVIRONMENT,
      configure: (cfg) => {
        cfg.upstreams = [
          { id: "m", name: "m", type: "anthropic", baseUrl: up.url, apiKey: "s", enabled: true },
          { id: "ag", name: "ag", type: "acp", acp: { command: process.versions.electron ? "node" : process.execPath, args: [FAKE_ACP_AGENT], cwdDefault: root, permissions: "allow-all", hints: false }, pricing: { "fake-big": { contextTokens: 1_000_000 } } },
        ];
        cfg.routes = [
          { match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true },
          { match: "ag/*", upstream: "ag", upstreamModel: "{1}", enabled: true },
        ];
        cfg.agentLoop = { ...cfg.agentLoop, enabled: true, permissions: "edit", roots: [root], readerModel: "" };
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
  /** A chat on Filament's loop on brain-model. → its id. */
  const chat = async () => {
    const made = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "agent/brain-model", preset: "plain" } });
    assert.equal(made.status, 200, await made.clone().text());
    return String((await made.json()).id);
  };
  /** The chat's switch as it stands. @param {string} id */
  const switchOf = async (id) => (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/switch`)).json()).switch;
  /**
   * A turn of the chat held at its first request while `during` runs, then let go. → the turn's answer.
   * @param {string} id @param {() => Promise<void>} during
   */
  const heldTurn = async (id, during) => {
    /** @type {() => void} */
    let release = () => {};
    hold = new Promise((r) => (release = () => r(undefined)));
    try {
      const going = shim.api(`/api/sessions/${encodeURIComponent(id)}/turns`, { method: "POST", body: { content: "read a.txt", stream: false } });
      await until(async () => (await switchOf(id))?.on?.upstream === "m", "the turn running on brain-model");
      // Its first round's request waits at the upstream: a switch answered now meets its next step, never its first.
      await until(() => held > 0, "the turn's first request held");
      await during();
      release();
      const r = await going;
      assert.equal(r.status, 200, await r.clone().text());
      return r;
    } finally {
      release();
      hold = Promise.resolve();
    }
  };

  // (fails before: yes — the command wrote the setting and said nothing of the running turn, which had no way from a
  // shell to switch at its next step)
  test("without --now the running turn goes on and the command says how --now switches it; with --now it follows at its next step", async () => {
    const id = await chat();
    await heldTurn(id, async () => {
      const said = await run(["set", "model.effort", "high", "--chat", id]);
      assert.equal(said.code, EXIT.ok, said.text);
      assert.match(said.out.join("\n"), /\nA turn runs in this chat on agent\/brain-model: it goes on there, and its next turn uses \S+\. --now switches it at its next step\.$/);
      // A write without --now answers the change next, as the command says, and the card says From its next turn (the
      // lead's X2): it left the card asking, a step one press away from moving the turn.
      assert.equal((await switchOf(id))?.pending?.follows, false, "its next turn, as the command said");
      // (fails before: yes — the line said nothing of the cache; brain-model takes no level inside the conversation)
      const plain = await run(["set", "model.effort", "high", "--chat", id, "--now"]);
      assert.equal(plain.code, EXIT.ok, plain.text);
      assert.match(plain.out.join("\n"), /Pending messages follow the switch/);
      assert.doesNotMatch(said.out.join("\n"), /Pending messages follow the switch/);
      assert.match(plain.out.join("\n"), /\nThe running turn goes on on \S+ from its next step, its cache written once more\.$/);
      const now = await run(["set", "model.effort", "high", "--chat", id, "--now", "--json"]);
      assert.equal(now.code, EXIT.ok, now.text);
      const j = JSON.parse(now.out.join("\n"));
      assert.deepEqual([j.changed, j.switch?.answered, j.switch?.pending?.kind, j.switch?.pending?.follows], [false, "step", "effort", true]);
      assert.equal((await switchOf(id))?.pending?.follows, true, "the turn follows it at its next step");
    });
  });

  // (fails before: yes — the lead's X2: a write without --now joined a step answered before, the command said the turn
  // goes on there, and the turn moved at that step)
  test("without --now after a step answered: that step waits for the next turn too, the command says so, and --now takes it back", async () => {
    const id = await chat();
    await heldTurn(id, async () => {
      const step = await run(["set", "model.effort", "high", "--chat", id, "--now"]);
      assert.equal(step.code, EXIT.ok, step.text);
      assert.equal((await switchOf(id))?.pending?.follows, true);
      const said = await run(["set", "model.effort", "low", "--chat", id]);
      assert.equal(said.code, EXIT.ok, said.text);
      assert.match(said.out.join("\n"), /\nA turn runs in this chat on agent\/brain-model: it goes on there, and its next turn uses \S+; the switch at its next step answered before waits for that turn too\. --now switches it at its next step\.$/);
      const p = (await switchOf(id))?.pending;
      assert.deepEqual([p?.follows, p?.waited], [false, true]);
      const again = await run(["set", "model.effort", "low", "--chat", id, "--now"]);
      assert.equal(again.code, EXIT.ok, again.text);
      const q = (await switchOf(id))?.pending;
      assert.deepEqual([q?.follows, q?.waited], [true, undefined]);
    });
  });

  // (fails before: no — the lead's mutation pass on X2 (Y6): an answer to a change whose step waited took back nothing of
  // that word, and the command went on saying the step answered before waits once the person had answered it)
  test("an answer to a change whose step waited clears that word: the command no longer says it", async () => {
    const id = await chat();
    await heldTurn(id, async () => {
      assert.equal((await run(["set", "model.effort", "high", "--chat", id, "--now"])).code, EXIT.ok);
      assert.equal((await run(["set", "model.effort", "low", "--chat", id])).code, EXIT.ok);
      const p = (await switchOf(id))?.pending;
      assert.deepEqual([p?.follows, p?.waited], [false, true]);
      const answered = await shim.api(`/api/sessions/${encodeURIComponent(id)}/switch`, { method: "POST", body: { when: "next", id: p?.id } });
      assert.equal(answered.status, 200, await answered.clone().text());
      assert.equal((await answered.json()).switch?.pending?.waited, undefined, "the view the card is drawn from");
      const said = await run(["set", "model.effort", "high", "--chat", id]);
      assert.equal(said.code, EXIT.ok, said.text);
      assert.match(said.out.join("\n"), /\nA turn runs in this chat on agent\/brain-model: it goes on there, and its next turn uses \S+\. --now switches it at its next step\.$/);
    });
  });

  // (fails before: yes — the owner's of 12-07: with Ask before a handoff off, Filament took the command's change at the
  // turn's next step by itself, where the command said the running turn goes on as it is)
  test("Ask before a handoff off: without --now the running turn still goes on as it is, as the command says; with --now it follows", async () => {
    const set = (/** @type {boolean} */ on) => shim.api("/api/config/fields", { method: "PATCH", body: { set: { "experimental.askHandoff": on } } });
    assert.equal((await set(false)).status, 200);
    try {
      const id = await chat();
      await heldTurn(id, async () => {
        const said = await run(["set", "model.effort", "high", "--chat", id]);
        assert.equal(said.code, EXIT.ok, said.text);
        assert.match(said.out.join("\n"), /it goes on there, and its next turn uses \S+\./);
        assert.equal((await switchOf(id))?.pending?.follows, false, "its next turn, as the command said");
        const now = await run(["set", "model.effort", "high", "--chat", id, "--now"]);
        assert.equal(now.code, EXIT.ok, now.text);
        assert.equal((await switchOf(id))?.pending?.follows, true);
        // (fails before: yes — the review of 12-07: a change that also moves what the page moved was refused in words that
        // sent the person to a card no chat showed, though Filament took it at the turn's next step)
        const page = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { model: { name: "brain-other" } } } });
        assert.equal(page.status, 200, await page.clone().text());
        const both = await run(["set", "model.effort", "low", "--chat", id, "--now"]);
        assert.equal(both.code, EXIT.ok, both.text);
        assert.match(both.out.join("\n"), /\nThe running turn goes on on \S+ from its next step\.$/);
        assert.equal((await switchOf(id))?.pending?.follows, true);
      });
    } finally {
      await set(true);
    }
  });

  // (fails before: yes — no --now, nor --carry)
  test("a move to another engine with --now and --carry: the turn ends at its next step, and the next goes on there carrying it", async () => {
    const id = await chat();
    await heldTurn(id, async () => {
      const said = await run(["set", "model.name", "ag/fake-big", "--chat", id, "--now", "--carry", "plain"]);
      assert.equal(said.code, EXIT.ok, said.text);
      assert.match(said.out.join("\n"), /unanswered message and pictures/);
      assert.match(said.out.join("\n"), /\nThe running turn ends at its next step, and Filament starts the next turn on ag\/fake-big, carrying plain\.$/);
      const p = (await switchOf(id))?.pending;
      assert.deepEqual([p?.kind, p?.follows, p?.carry], ["engine", true, "plain"]);
    });
    const turns = await until(() => {
      const all = /** @type {any} */ (shim.app.memory.archive).turnBodies(id);
      return all.filter((/** @type {any} */ t) => t.finished).length >= 2 ? all : null;
    }, "the turn that goes on, finished", { timeoutMs: 20_000 });
    assert.deepEqual(turns.map((/** @type {any} */ t) => [t.meta?.by || "person", t.meta?.facts?.upstream]), [["person", "agent-loop"], ["switch", "ag"]]);
  });

  // (fails before: yes — --now and --carry were read as words, or not at all)
  test("--now and --carry are refused where they cannot go, in the command line's words; a carry that side does not take, in the server's", async () => {
    const id = await chat();
    for (const [argv, words] of /** @type {[string[], RegExp][]} */ ([
      // (fails before: yes — a speed change with --now could save a setting it could not apply mid-turn)
      [["set", "model.codexSpeed", "fast", "--chat", id, "--now"], /^filament set: Codex speed takes effect on the next turn/],
      [["set", "model.effort", "high", "--chat", id, "--carry", "plain"], /^filament set: --carry goes with --now/],
      [["set", "model.effort", "high", "--defaults", "--now"], /^filament set: --now switches the turn running in one chat: with --chat <id>/],
      [["set", "loop.permissions", "ask", "--chat", id, "--now"], /^filament set: --now switches a running turn's model or effort: model\.name, model\.effort/],
      [["set", "model.effort", "high", "--chat", id, "--now", "--carry"], /^filament set: --carry names what a move to another engine carries/],
      // (fails before: yes — the owner's of 12-07: no side model could be named for a side summary)
      [["set", "model.name", "ag/fake-big", "--chat", id, "--now", "--carry", "plain", "--side-model", "brain-other"], /^filament set: --side-model goes with --carry side/],
      [["set", "model.name", "ag/fake-big", "--chat", id, "--now", "--carry", "side", "--side-model"], /^filament set: --side-model names the model that writes the summary/],
      // (fails before: yes — the review of 12-07: an empty value, an unset shell variable's, was read as none given, and the
      // switch went on with the chat's side model; a blank one wrote the setting, then failed)
      [["set", "model.name", "ag/fake-big", "--chat", id, "--now", "--carry", "side", "--side-model", ""], /^filament set: --side-model names the model that writes the summary/],
      [["set", "model.name", "ag/fake-big", "--chat", id, "--now", "--carry", "side", "--side-model", "  "], /^filament set: --side-model names the model that writes the summary/],
      [["set", "model.name", "ag/fake-big", "--chat", id, "--now", "--carry", ""], /^filament set: --carry names what a move to another engine carries/],
    ])) {
      const r = await run(argv);
      assert.equal(r.code, EXIT.usage, `${argv.join(" ")}: ${r.text}`);
      assert.match(r.err.join("\n"), words, argv.join(" "));
    }
    const idle = await run(["set", "model.effort", "low", "--chat", id, "--now"]);
    assert.equal(idle.code, EXIT.ok, idle.text);
    assert.match(idle.out.join("\n"), /\nNo turn runs in this chat: its next turn uses it\.$/);
    await heldTurn(id, async () => {
      const r = await run(["set", "model.name", "ag/fake-big", "--chat", id, "--now", "--carry", "send"]);
      assert.notEqual(r.code, EXIT.ok);
      assert.match(r.err.join("\n"), /into a coding agent, carry is one of words, fold, fold\+2, plain, handoff, side/);
      // (fails before: yes — no --side-model) A side model named for a side summary goes with the answer, this once.
      const side = await run(["set", "model.name", "ag/fake-big", "--chat", id, "--now", "--carry", "side", "--side-model", "brain-other"]);
      assert.equal(side.code, EXIT.ok, side.text);
      assert.match(side.out.join("\n"), /carrying side written by brain-other\.$/);
      const p = (await switchOf(id))?.pending;
      assert.deepEqual([p?.carry, p?.sideModel], ["side", "brain-other"]);
      // Back on the loop, so the turn's end moves nothing.
      assert.equal((await run(["set", "model.name", "agent/brain-model", "--chat", id])).code, EXIT.ok);
    });
  });

  // (fails before: yes — the write's answer said nothing of the switch, so the command read the one standing afterwards
  // with a GET of its own, which another client's change could have replaced)
  test("a write's answer names the change its running turn may follow as the write left it, by the settings it moves; --now refuses one that moves a setting it did not set", async () => {
    const id = await chat();
    await heldTurn(id, async () => {
      const w = await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`, { method: "PATCH", body: { patch: { "model.name": "brain-other" } } });
      assert.equal(w.status, 200, await w.clone().text());
      const p = (await w.json()).switch?.pending;
      assert.deepEqual([p?.kind, p?.set], ["model", { "model.name": "brain-other" }]);
      // A level now, with --now: the change waiting moves the model too, which this command did not set.
      const r = await run(["set", "model.effort", "low", "--chat", id, "--now"]);
      assert.equal(r.code, EXIT.failed, r.text);
      assert.match(r.err.join("\n"), /model\.effort is low for chat \S+ \(it was not set\)\. --now did not switch the running turn: the change waiting also moves model\.name, which this command did not set/);
      assert.equal((await switchOf(id))?.pending?.follows, null, "nothing was answered");
      assert.equal((await run(["set", "model.name", "agent/brain-model", "--chat", id])).code, EXIT.ok);
      assert.equal((await run(["set", "model.effort", "--unset", "--chat", id])).code, EXIT.ok);
    });
  });

  // (fails before: yes — a second read of the review of 12-06's fix: a setting moved to no effect, the flex tier on a
  // model that has none, was named among the settings the change moves, and --now refused for it)
  test("a setting moved to no effect is no part of the change: --now answers the level it set", async () => {
    const id = await chat();
    await heldTurn(id, async () => {
      const flex = await run(["set", "model.flex", "true", "--chat", id]);
      assert.equal(flex.code, EXIT.ok, flex.text);
      assert.equal((await switchOf(id))?.pending ?? null, null, "brain-model has no flex tier: nothing to switch");
      const r = await run(["set", "model.effort", "low", "--chat", id, "--now", "--json"]);
      assert.equal(r.code, EXIT.ok, r.text);
      const j = JSON.parse(r.out.join("\n"));
      assert.deepEqual([j.switch?.answered, j.switch?.pending?.set], ["step", { "model.effort": "low" }]);
    });
  });
});

describe("filament set --now answers the change its own write made", () => {
  const on = { name: "agent/brain-model", upstream: "m", agent: false, base: "brain-model", effort: "medium" };
  /** A pending change as the write's answer, or the switch's row, says it. @param {number} id @param {Record<string, any>} set @param {string} kind */
  const pending = (id, set, kind = "effort") => ({ id, kind, changed: [], cache: "rewrites", account: false, name: `p${id}`, to: {}, problem: null, follows: null, carry: null, cannot: null, stays: null, set });
  /**
   * A client whose write answers `wrote` and whose switch row answers `row`; what the command posted.
   * @param {any} wrote @param {any} row
   */
  const stub = (wrote, row) => {
    /** @type {any[]} */
    const posted = [];
    const client = {
      patch: async () => wrote,
      get: async () => row,
      post: async (/** @type {string} */ _route, /** @type {any} */ body) => {
        posted.push(body);
        return { ok: true, switch: { on, pending: { ...(row?.switch?.pending || wrote?.switch?.pending), follows: true } } };
      },
    };
    return { client, posted };
  };
  const effortLow = { words: ["model.effort", "low"], flags: { chat: "c1", now: /** @type {true} */ (true) } };

  // (fails before: yes — the command stepped what its GET found after the write: another client's newer move, id 2)
  test("another client's change made after the write is never the one answered", async () => {
    const { client, posted } = stub(
      { changes: [{ path: "model.effort", from: "medium", to: "low" }], flat: { "model.effort": "low" }, switch: { on, pending: pending(1, { "model.effort": "low" }) } },
      { switch: { on, pending: pending(2, { "model.name": "ag/fake-big", "model.effort": "low" }, "engine") } },
    );
    const out = await runSet(client, effortLow);
    assert.deepEqual(posted, [{ when: "step", id: 1 }]);
    assert.equal(out.json.switch?.answered, "step");
  });

  // (fails before: yes — the command stepped the change standing, a model change of someone else's with it)
  test("a change waiting that moves a setting this command did not set is refused, saying the write was made", async () => {
    const { client, posted } = stub({ changes: [{ path: "model.effort", from: "medium", to: "low" }], flat: { "model.effort": "low" }, switch: { on, pending: pending(4, { "model.name": "brain-other", "model.effort": "low" }, "model") } }, null);
    await assert.rejects(runSet(client, effortLow), (/** @type {any} */ e) => {
      assert.equal(e.code, EXIT.failed);
      assert.match(e.message, /^model\.effort is low for chat c1 \(it was medium\)\. --now did not switch the running turn: the change waiting also moves model\.name, which this command did not set: answer it on the chat's card, or put model\.name back to what the turn runs on first\.$/);
      return true;
    });
    assert.deepEqual(posted, []);
  });

  // (fails before: no — a repeat stepped the change standing; kept so the binding still answers it)
  test("the same value set again answers the change already waiting for it", async () => {
    const waiting = { switch: { on, pending: pending(3, { "model.effort": "low" }) } };
    const { client, posted } = stub({ changes: [], flat: { "model.effort": "low" }, ...waiting }, waiting);
    const out = await runSet(client, effortLow);
    assert.deepEqual(posted, [{ when: "step", id: 3 }]);
    assert.equal(out.json.changed, false);
  });

  // (fails before: yes — an older Filament's change was stepped unread)
  test("a Filament that does not say what a change moves is not answered blind", async () => {
    const { client, posted } = stub({ changes: [{ path: "model.effort", from: "medium", to: "low" }], flat: { "model.effort": "low" } }, { switch: { on, pending: { ...pending(5, {}), set: undefined } } });
    await assert.rejects(runSet(client, effortLow), /does not say which settings the change waiting moves/);
    assert.deepEqual(posted, []);
  });

  // (fails before: yes — a second read of the review of 12-06's fix: a switch that could not be read failed the write's
  // answer, the chat's settings written all the same)
  test("the write's answer where the switch cannot be read: the write said made, the switch left out for the command to read", async () => {
    /** @type {string[]} */
    const warned = [];
    const sessions = {
      patchSettings: () => ({ changes: [{ path: "model.effort", from: "medium", to: "low" }], flat: { "model.effort": "low" } }),
      switchOf: () => {
        throw new Error("its upstream is gone");
      },
    };
    const call = createRouter(sessionRoutes(/** @type {any} */ ({ memory: {}, usage: {}, ops: {}, sessions, config: { get: () => ({}) }, log: (/** @type {string} */ _level, /** @type {string} */ line) => warned.push(line) })));
    const m = call("PATCH", "/sessions/c1/settings");
    assert.ok(m, "the route has a row");
    let body = "";
    let status = 0;
    const res = { headersSent: false, writableEnded: false, setHeader() {}, getHeader() {}, writeHead: (/** @type {number} */ s) => void (status = s), write: (/** @type {string} */ c) => void (body += c), end: (/** @type {string} */ c = "") => void (body += c), on() {} };
    const url = new URL("http://127.0.0.1/sessions/c1/settings");
    await m.handler(/** @type {any} */ ({ req: { headers: {}, method: "PATCH", socket: { remoteAddress: "127.0.0.1" }, on() {} }, res, url, path: url.pathname, method: "PATCH", params: m.params, json: async () => ({ patch: { model: { effort: "low" } } }) }), /** @type {any} */ ({}));
    assert.equal(status, 200, body);
    const answer = JSON.parse(body);
    assert.deepEqual([answer.flat, "switch" in answer], [{ "model.effort": "low" }, false]);
    assert.match(warned.join("\n"), /chat c1's settings were written, and the switch its running turn may follow was not read for the answer \(its upstream is gone\)/);
  });
});
