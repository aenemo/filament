// @ts-check
// Traffic's cancel row on a chat turn's own request ends the turn as the page's Stop ends it (sessions/turn-stop.js):
// the agent loop's run takes the stop steer. What else the row is pressed on is cancelled as before: a coding agent's
// turn, whose cancel is its own; an outside client's request, whose hang-up stays one; a call inside a turn. The route
// alone, its parts stood in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { trafficRoutes } from "../src/http/admin/traffic.js";
import { createRouter } from "../src/http/router.js";

class FakeRes {
  status = 0;
  body = "";
  headersSent = false;
  writableEnded = false;
  setHeader() {}
  getHeader() {}
  /** @param {number} s */
  writeHead(s) {
    this.status = s;
    this.headersSent = true;
    return this;
  }
  /** @param {string} c */
  write(c) {
    this.body += c;
  }
  end(c = "") {
    this.body += c;
    this.writableEnded = true;
  }
  on() {}
}

/**
 * The cancel row pressed on request r1, in flight: its record, and the kind of run under its id (none: null).
 * @param {any} record @param {string | null} kind
 */
async function cancelRow(record, kind) {
  /** @type {string[]} */
  const aborted = [];
  /** @type {any[]} */
  const steered = [];
  const a = {
    config: { get: () => ({ server: {} }) },
    usage: { byId: new Map([["r1", { id: "r1", ...record }]]) },
    liveAborts: new Map([["r1", { abort: () => void aborted.push("r1") }]]),
    runs: {
      getRun: () => (kind ? { kind } : null),
      steer: (/** @type {string} */ id, /** @type {any} */ o) => (steered.push([id, o.kind]), { ok: true }),
    },
  };
  const m = createRouter(trafficRoutes(a))("POST", "/requests/r1/cancel");
  assert.ok(m, "the cancel row has its route");
  const res = new FakeRes();
  await m.handler(/** @type {any} */ ({ req: { headers: {}, method: "POST", on() {} }, res, url: new URL("http://x/requests/r1/cancel"), path: "/requests/r1/cancel", method: "POST", params: m.params, json: async () => ({}) }), a);
  assert.equal(res.status, 200, res.body);
  return { aborted, steered };
}

test("Traffic's cancel row on a chat turn's own request steers the agent loop's run to its stop, as the page's Stop does", async () => {
  assert.deepEqual(await cancelRow({ api: "session" }, "agent-turn"), { aborted: [], steered: [["r1", "stop"]] });
});

test("Traffic's cancel row cancels what is no loop's chat turn: a coding agent's turn, an outside client's request, a call inside a turn", async () => {
  for (const [what, record, kind] of /** @type {[string, any, string | null][]} */ ([
    ["a coding agent's turn", { api: "session" }, "coding-agent"],
    ["an outside client's request through the loop", {}, "agent-turn"],
    ["a call inside a turn", { agentOf: "r0" }, null],
    ["a summary's call", { forkFor: "r0" }, null],
  ])) assert.deepEqual(await cancelRow(record, kind), { aborted: ["r1"], steered: [] }, what);
});
