// Which chats use the Fallback order (the owner's of 12-19: one order for every chat, itself the consent to use its
// rows; a thread takes its parent's choice): a chat Filament makes is stamped `model.fallbackOrder` where its settings
// do not say, one made from a chat takes that chat's choice, and another machine's agents' chat never is.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startApp } from "./helpers/app.js";
import { removeDirs } from "./helpers/wait.js";

describe("the chats that use the Fallback order", () => {
  /** @type {Awaited<ReturnType<typeof startApp>>} */
  let shim;
  let root = "";
  before(async () => {
    root = mkdtempSync(join(tmpdir(), "filament-fallback-chats-"));
    shim = await startApp({
      configure: (cfg) => {
        cfg.upstreams = [{ id: "m", name: "m", type: "anthropic", baseUrl: "http://127.0.0.1:9", apiKey: "s", enabled: true }];
        cfg.routes = [{ match: "brain-*", upstream: "m", upstreamModel: "{model}", enabled: true }];
      },
    });
  });
  after(async () => {
    await shim?.stop();
    await removeDirs(root);
  });
  /** A chat made at the door, its id. @param {any} [settings] */
  const made = async (settings) => {
    const r = await shim.api("/api/sessions", { method: "POST", body: { cwd: root, model: "brain-model", ...(settings ? { settings } : {}) } });
    assert.equal(r.status, 200, await r.clone().text());
    return String((await r.json()).id);
  };
  /** Whether the chat uses the order, and whose that is. @param {string} id */
  const order = async (id) => {
    const s = /** @type {any} */ (await (await shim.api(`/api/sessions/${encodeURIComponent(id)}/settings`)).json());
    return { on: s.flat["model.fallbackOrder"], from: s.sources["model.fallbackOrder"] };
  };
  /** @param {any} args */
  const create = (args) => String(/** @type {any} */ (shim.app).sessions.create({ cwd: root, model: "brain-model", title: "a chat", ...args }).id);

  // (fails before: yes — a new chat ran on its own pick alone until the composer's Automatic was chosen in it)
  test("a new chat uses it, as its own; one whose settings say otherwise keeps them", async () => {
    assert.deepEqual(await order(await made()), { on: true, from: "session" });
    assert.deepEqual(await order(await made({ model: { fallbackOrder: false } })), { on: false, from: "session" });
  });

  // (fails before: yes — as above)
  test("a thread takes its parent's choice; its own settings win", async () => {
    const on = await made();
    const off = await made({ model: { fallbackOrder: false } });
    assert.deepEqual(await order(create({ thread: on })), { on: true, from: "session" });
    assert.deepEqual(await order(create({ thread: off })), { on: false, from: "session" });
    assert.deepEqual(await order(create({ thread: off, settings: { model: { fallbackOrder: true } } })), { on: true, from: "session" });
  });

  // (fails before: no — it guards that another machine's agents never run on this machine's order)
  test("another machine's agents' chat is not stamped, nor one made with the order left out", async () => {
    assert.notEqual((await order(create({ agents: true }))).from, "session");
    assert.notEqual((await order(create({ order: false }))).from, "session");
  });
});
