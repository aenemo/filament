// @ts-check
// Other machines' chats in this computer's left bar (the owner's of 12-02): every machine's listed by default, and one
// left out where the person says so — in the left bar's Machines, a machine's ⋯ in the app's machines menu, its card in
// Settings › Remote access or `filament desk` — kept for the data folder (`ui.desk.hidden`), so each of those places
// says the same and a move made in one holds in the others. Each move is made against the configuration as it stands,
// read again where another write moved it meanwhile.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DESK_HIDDEN, deskHiddenAfter, deskHiddenOf, deskMachineId, deskMachineName, deskMachinesOf, moveDeskHidden } from "../src/core/desk-hidden.js";
import { fieldLeaf } from "../src/app/config-fields.js";
import { configMoved, deskHidden, onConfigMoved, setDeskHidden, state } from "../src/ui/harness/state.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

describe("the machines left out (src/core/desk-hidden.js)", () => {
  // (fails before: yes — the left bar kept the machines it left out in one page's own storage: the app's menu, Settings
  // and the command line had nothing to read or move)
  test("a setting of the data folder's, empty by default: every machine's chats listed", () => {
    const leaf = /** @type {any} */ (fieldLeaf(DESK_HIDDEN));
    assert.deepEqual([leaf.type, leaf.default, leaf.itemType], ["array", [], "string"]);
    assert.deepEqual(deskHiddenOf({}), []);
    assert.deepEqual(deskHiddenOf({ ui: { desk: { hidden: ["AbC", "abc", "", 3, " d1 "] } } }), ["abc", "d1"], "ids in lower case, each once, nothing that is no id");
  });

  // (fails before: yes — the command line had no way to read which machines the desktop app drives)
  test("the app's machines as its file holds them, read by the app's own rule: ids in lower case, each once, This computer's slot and no-ids passed over, a name or its id", async () => {
    const { idOf, readKept } = await import("../desktop/lib/machines.js");
    assert.equal(idOf, deskMachineId, "one rule for the app and the command line");
    const file = { machines: [{ id: "M-Mac", name: " Mac mini ", off: true }, { id: "m-mac", name: "again" }, { id: "local", name: "Here" }, { id: "no id!", name: "Bad" }, { id: "m-box", name: "" }, null, "x"], here: { color: "blue" } };
    assert.deepEqual(deskMachinesOf(file), [{ id: "m-mac", name: "Mac mini", off: true }, { id: "m-box", name: "m-box", off: false }]);
    assert.deepEqual(deskMachinesOf({}), []);
    assert.equal(deskMachineName("x".repeat(70), "id").length, 64);
    // The app reads the same machines from the same file.
    const dir = mkdtempSync(join(tmpdir(), "filament-desk-machines-"));
    try {
      writeFileSync(join(dir, "machines.json"), JSON.stringify(file));
      assert.deepEqual(readKept(join(dir, "machines.json")).map((m) => ({ id: m.id, name: m.name, off: m.off === true })), deskMachinesOf(file));
    } finally {
      removeTreeSync(dir);
    }
  });

  test("a move leaves out or lists each machine named, the others kept in their order", () => {
    assert.deepEqual(deskHiddenAfter(["a", "b"], { c: true }), ["a", "b", "c"]);
    assert.deepEqual(deskHiddenAfter(["a", "b", "c"], { b: false }), ["a", "c"]);
    assert.deepEqual(deskHiddenAfter(["a"], { a: true, b: false }), ["a"], "already so: nothing moves");
  });

  // (fails before: yes — as above)
  test("written against the configuration as it stands: read again where another write moved it, nothing written where nothing moves", async () => {
    let config = { ui: { desk: { hidden: ["a"] } } };
    let version = 4;
    /** @type {{ list: string[], base: number }[]} */
    const writes = [];
    let raced = false;
    const io = {
      read: async () => ({ config: structuredClone(config), version }),
      /** @param {string[]} list @param {number} base */
      write: async (list, base) => {
        writes.push({ list, base });
        // Another window left out "b" between this read and this write.
        if (!raced) {
          raced = true;
          config = { ui: { desk: { hidden: ["a", "b"] } } };
          version = 5;
          return { stale: true };
        }
        config = { ui: { desk: { hidden: list } } };
        version++;
      },
    };
    assert.deepEqual(await moveDeskHidden(io, { c: true }), ["a", "b", "c"], "the other window's move kept");
    assert.deepEqual(writes, [{ list: ["a", "c"], base: 4 }, { list: ["a", "b", "c"], base: 5 }]);
    assert.deepEqual(await moveDeskHidden(io, { c: true }), ["a", "b", "c"]);
    assert.equal(writes.length, 2, "already left out: nothing written");
    const busy = { read: io.read, write: async () => ({ stale: true }) };
    await assert.rejects(moveDeskHidden(busy, { z: true }), /the setting kept changing while it was written: try again/);
  });
});

describe("the page's move (state.js `setDeskHidden`)", () => {
  /**
   * A Filament that keeps `ui.desk.hidden` and its version as /api/state and PATCH /api/config/fields answer them, a
   * base older than the setting's last move refused as stale. @param {{ refuse?: string, raceOnce?: string[] }} [o]
   */
  const serve = (o = {}) => {
    const srv = { hidden: /** @type {string[]} */ (["m1"]), version: 7, patches: /** @type {any[]} */ ([]), movedAt: 7 };
    /** @type {any} */ (globalThis).fetch = async (/** @type {string} */ url, /** @type {any} */ init) => {
      const json = (/** @type {number} */ status, /** @type {any} */ body) => ({ ok: status < 400, status, statusText: "", json: async () => body });
      if (url === "/api/state") return json(200, { config: { ui: { desk: { hidden: [...srv.hidden] } } }, configVersion: srv.version });
      if (url === "/api/config/fields" && init?.method === "PATCH") {
        const b = JSON.parse(init.body);
        srv.patches.push(b);
        if (o.refuse) return json(403, { error: o.refuse });
        if (o.raceOnce && srv.patches.length === 1) {
          srv.hidden = o.raceOnce;
          srv.movedAt = ++srv.version;
        }
        if (b.base < srv.movedAt) return json(409, { error: "This setting changed since the page read it: read it again", stale: true });
        srv.hidden = b.set["ui.desk.hidden"];
        srv.movedAt = ++srv.version;
        return json(200, { ok: true });
      }
      return json(404, { error: "no such route" });
    };
    return srv;
  };
  /** @param {() => Promise<void>} fn */
  const withPage = async (fn) => {
    const was = state.config;
    try {
      state.config = { ui: { desk: { hidden: ["m1"] } } };
      await fn();
    } finally {
      state.config = was;
      delete (/** @type {any} */ (globalThis).fetch);
    }
  };

  // (fails before: yes — as above)
  test("the page's copy moves at once, the data folder's against its version, another window's move kept", () =>
    withPage(async () => {
      const srv = serve({ raceOnce: ["m1", "m2"] });
      const going = setDeskHidden({ m3: true, m1: false });
      assert.deepEqual([...deskHidden()], ["m3"], "the bar draws it before the server answers");
      assert.deepEqual(await going, { ok: true });
      assert.deepEqual(srv.hidden, ["m2", "m3"], "m2, left out elsewhere meanwhile, stays out");
      assert.deepEqual(srv.patches.map((p) => [p.set["ui.desk.hidden"], p.base]), [[["m3"], 7], [["m2", "m3"], 8]]);
      assert.deepEqual([...deskHidden()], ["m2", "m3"]);
    }));

  test("a refusal is said and never thrown: the page's copy as the configuration last said it", () =>
    withPage(async () => {
      serve({ refuse: "a view-only device's page writes no setting" });
      const got = await setDeskHidden({ m2: true });
      assert.deepEqual(got, { ok: false, error: "a view-only device's page writes no setting" });
      assert.deepEqual([...deskHidden()], ["m1"]);
    }));

  // (fails before: yes — x98's second read: a second move made while the first was written showed the first undone, and
  // a read of /api/state landing meanwhile took a move not yet answered off the bar)
  test("two moves at once in one page: each stands from its press on, over every read, and both are kept", () =>
    withPage(async () => {
      const srv = serve();
      /** @type {string[][]} */
      const heard = [];
      const off = onConfigMoved(() => heard.push([...deskHidden()].sort()));
      try {
        const a = setDeskHidden({ m2: true });
        const b = setDeskHidden({ m3: true, m1: false });
        assert.deepEqual([...deskHidden()].sort(), ["m2", "m3"], "both at once");
        // app.js reads /api/state meanwhile: the moves not answered yet stand over it.
        state.config = { ui: { desk: { hidden: ["m1"] } } };
        assert.deepEqual([...deskHidden()].sort(), ["m2", "m3"]);
        assert.deepEqual(await Promise.all([a, b]), [{ ok: true }, { ok: true }]);
        assert.deepEqual([...srv.hidden].sort(), ["m2", "m3"], "both kept, the second read again after the first's write");
        assert.deepEqual([...deskHidden()].sort(), ["m2", "m3"]);
        assert.ok(heard.length >= 3 && heard.slice(1).every((h) => h.join(" ") === "m2 m3"), `never one undone: ${JSON.stringify(heard)}`);
      } finally {
        off();
      }
    }));

  // (fails before: yes — the outside review's: a show asked while the hide before it was written read the setting before
  // that hide landed, wrote nothing, and the hide landing after it left the machine out)
  test("one machine left out and listed again at once: each written in the order asked, the last one asked stands", () =>
    withPage(async () => {
      const srv = serve();
      /** @type {() => void} */
      let land = () => {};
      const fetched = /** @type {any} */ (globalThis).fetch;
      // The hide's write is held until the show has read the setting, as on a slow network.
      /** @type {any} */ (globalThis).fetch = async (/** @type {string} */ url, /** @type {any} */ init) => {
        if (init?.method === "PATCH" && srv.patches.length === 0) await new Promise((r) => (land = () => r(null)));
        return fetched(url, init);
      };
      const hide = setDeskHidden({ m2: true });
      const show = setDeskHidden({ m2: false });
      assert.deepEqual([...deskHidden()], ["m1"], "listed again before the server answers");
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      land();
      assert.deepEqual(await Promise.all([hide, show]), [{ ok: true }, { ok: true }]);
      assert.deepEqual(srv.hidden, ["m1"], "listed, as asked last");
      assert.deepEqual(srv.patches.map((p) => p.set["ui.desk.hidden"]), [["m1", "m2"], ["m1"]], "the hide, then the show over it");
      assert.deepEqual([...deskHidden()], ["m1"]);
    }));

  // (fails before: yes — the card in Settings › Remote access and the left bar each drew the page's copy as it stood
  // when they last drew, and neither heard the other move it)
  test("what hears the configuration hears each move of the page's own, at once; a hearer that throws keeps none of the others from it; one let go hears no more", () =>
    withPage(async () => {
      serve({ refuse: "a view-only device's page writes no setting" });
      /** @type {string[][]} */
      const heard = [];
      const quiet = console.error;
      console.error = () => {};
      const offThrows = onConfigMoved(() => {
        throw new Error("a hearer's own failure");
      });
      const off = onConfigMoved(() => heard.push([...deskHidden()]));
      try {
        const going = setDeskHidden({ m2: true });
        assert.deepEqual(heard, [["m1", "m2"]], "heard before the server answers");
        await going;
        assert.deepEqual(heard.at(-1), ["m1"], "heard as the refusal puts it back");
        off();
        const count = heard.length;
        configMoved();
        assert.equal(heard.length, count);
      } finally {
        offThrows();
        off();
        console.error = quiet;
      }
    }));
});
