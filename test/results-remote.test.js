// @ts-check
// A part of a server's answer Filament kept as a file for a conversation (s6 g-results) is read by that conversation's
// agent wherever it runs (t-results-remote): in a chat another machine's agents started, whose calls never touch
// Filament's data folder (s0d), the read hand reads that file, as the words that named it said — and still nothing else
// there: not another conversation's, not a whole answer kept for recall, not its folder, a search or a command.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { keepFromAgents } from "../src/adapters/tools/fs-fence.js";
import { FILAMENT_FOLDER_WORDS, createAgentPermits } from "../src/app/agent-permits.js";
import { createResultStore } from "../src/app/result-store.js";
import { filedParts } from "../src/app/served-answer.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

/** The chat's conversation, as Filament's door names it, and another's. */
const KEY = "turn:t1";
const OTHER = "turn:t2";

let top = "";
let proj = "";
let data = "";
/** @type {() => void} */
let unkeep = () => {};
/** @type {ReturnType<typeof createResultStore>} */
let store;
before(() => {
  top = mkdtempSync(join(tmpdir(), "filament-results-remote-"));
  proj = join(top, "proj");
  data = join(top, "data");
  mkdirSync(proj, { recursive: true });
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "owner.key"), "fok_secret");
  unkeep = keepFromAgents(data);
  store = createResultStore({ dir: join(data, "results"), sweepEveryMs: null });
});
after(() => {
  store.close();
  unkeep();
  removeTreeSync(top);
});

/** A read of `path`. @param {string} path */
const read = (path) => ({ name: "read", input: { path } });

// (fails before: yes — the data folder's fence refused every path in it: a sound kept for the chat could not be read there)
test("another machine's agents' chat reads the file a sound part was kept as, and nothing else in Filament's data folder", async () => {
  // A sound its agent's program leaves out, kept as a file of the conversation's, the words naming where.
  const sound = { type: "audio", data: Buffer.from("RIFF....WAVEfmt ").toString("base64"), mimeType: "audio/wav" };
  const served = await filedParts({ content: [{ type: "text", text: "here" }, sound] }, { limits: /** @type {any} */ ({ binary: { audio: "dropped" } }), results: store, key: KEY });
  const path = /it is kept at (.+)\]$/.exec(served.content[1].text)?.[1] || "";
  assert.ok(path.startsWith(join(data, "results")), served.content[1].text);
  assert.equal(store.filed(KEY, path), true);
  assert.equal(store.filed(OTHER, path), false, "another conversation's");

  const permits = (/** @type {any} */ mode) => createAgentPermits({ rules: [], modeNow: () => mode, learned: null, agentsDevice: true, ownFiled: (p) => store.filed(KEY, p) });
  for (const mode of ["edit", "read-only", "ask"]) {
    assert.equal(permits(mode).judge([read(path)], proj).verdict, "run", `${mode}: the file as named`);
  }
  if (process.platform === "win32") assert.equal(permits("edit").judge([read(path.replace(/\\/g, "/").toUpperCase())], proj).verdict, "run", "however Windows says the same path");
  assert.equal(permits("edit").allowed([read(path)], proj).verdict, "run", "a yes to it as well");

  // Nothing else there: the owner key, a whole answer kept for recall, another conversation's part, the folder, a search,
  // a command that reads the same file.
  const answer = join(dirname(path), `${(await store.put(KEY, "a whole answer")).replace(/^r:/, "")}.txt`);
  const theirs = await store.putFile(OTHER, new Uint8Array([1, 2, 3]), "wav");
  const refused = [
    read(join(data, "owner.key")),
    read(answer),
    read(theirs),
    read(dirname(path)),
    read(join(dirname(path), "0123456789ab.wav")),
    { name: "grep", input: { pattern: "x", path: dirname(path) } },
    { name: "bash", input: { command: `cat "${path}"` } },
    { name: "write", input: { path, content: "x" } },
  ];
  for (const c of refused) {
    const v = permits("edit").judge([c], proj);
    assert.equal(v.verdict, "refuse", JSON.stringify(c));
    assert.equal(v.why, `Filament, as ${FILAMENT_FOLDER_WORDS}`, JSON.stringify(c));
    assert.equal(permits("edit").allowed([c], proj).verdict, "refuse", `and a yes to ${JSON.stringify(c)}`);
  }
  assert.equal(permits("edit").judge([read(path), read(join(data, "owner.key"))], proj).verdict, "refuse", "one beside it refuses the request");
  // A chat that keeps nothing for it reads none of it, as before.
  assert.equal(createAgentPermits({ rules: [], modeNow: () => "edit", learned: null, agentsDevice: true }).judge([read(path)], proj).verdict, "refuse");
});

// (fails before: yes — a read whose `path` named the kept file passed the data folder's fence whole, whatever else it named)
test("a read that names the kept file and another place in Filament's data folder is refused", async () => {
  const key = await store.putFile(KEY, new Uint8Array([4, 5, 6]), "png");
  assert.equal(store.filed(KEY, key), true);
  const permits = createAgentPermits({ rules: [], modeNow: () => "edit", learned: null, agentsDevice: true, ownFiled: (p) => store.filed(KEY, p) });
  const owner = join(data, "owner.key");
  for (const input of [{ path: key, paths: [owner] }, { path: key, also: owner }]) {
    const c = { name: "read", input };
    assert.equal(permits.judge([c], proj).verdict, "refuse", JSON.stringify(input));
    assert.equal(permits.allowed([c], proj).verdict, "refuse", `and a yes to ${JSON.stringify(input)}`);
  }
  // With nothing else named, the same read runs.
  assert.equal(permits.judge([{ name: "read", input: { path: key, offset: 1, limit: 10 } }], proj).verdict, "run");
});
