// @ts-check
// A file's turn (src/adapters/tools/file-turn.js): the calls Filament makes on a person's file go one at a time, each
// whole, by the file as the filesystem knows it — the hands' read, write and edit (hands.js), an agent's own write
// through Filament (local-hands.js) — and their disk's waits are off the server's thread, a command's output kept by
// the line cap too. Beside a busy disk one small write can take seconds: made on the thread, every chat's streams,
// hooks and timers would wait with it. A write's guard and its write, an edit's read, change and write, a read's look
// and bytes are each one step, so no other call changes what a call looked at, and a read never has a write half made.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runHand, disposeSpills, changedSightings, sightFile } from "../src/adapters/tools/hands.js";
import { LocalHands } from "../src/adapters/tools/local-hands.js";
import { gate, removeDirs, scaledMs, until } from "./helpers/wait.js";
import { removeTreeSync } from "../src/files/remove-tree.js";

// Where the filesystem has it: the hands write a file where the fence finds it lands, by that path.
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "filament-file-turn-")));
after(async () => {
  disposeSpills();
  await removeDirs(dir);
});

/** How long a write made with the thread's own call is held, the thread waiting. */
const HOLD_MS = 1000;
/** The timer set as a write is held. */
const TIMER_MS = 20;
const fsp = fs.promises;
/** Whether this machine makes a link to a file: Windows does with Developer Mode or for an administrator. */
const fileLinks = (() => {
  // In a folder of its own, removed whole after, the link to nothing with it.
  const at = mkdtempSync(join(tmpdir(), "filament-file-turn-link-"));
  try {
    symlinkSync(join(at, "nothing"), join(at, "link"), "file");
    return true;
  } catch {
    return false;
  } finally {
    removeTreeSync(at);
  }
})();

/**
 * The writes and reads of files made off the thread, each through `write` or `read` by the file it is of:
 * fs.promises' writeFile and readFile, and a write or a read through a handle fs.promises' open gave (the hands' write
 * and edit, fs-fence.js `writeInside`). A file made new is written under a name of its own beside it first
 * (`<name>.<8 hex>.tmp`), told by the name it is made for. Each makes its step itself (`go`). Undone by the answer.
 * @param {{ write?: (path: string, data: any, go: () => Promise<any>) => Promise<any>, read?: (path: string, go: () => Promise<any>) => Promise<any> }} o
 * @returns {() => void}
 */
const throughDisk = ({ write = (_p, _d, go) => go(), read = (_p, go) => go() }) => {
  const real = { writeFile: fsp.writeFile, readFile: fsp.readFile, open: fsp.open };
  fsp.writeFile = /** @type {any} */ ((/** @type {any} */ p, /** @type {any} */ d, /** @type {any[]} */ ...a) => write(String(p), d, () => real.writeFile(p, d, ...a)));
  fsp.readFile = /** @type {any} */ ((/** @type {any} */ p, /** @type {any[]} */ ...a) => read(String(p), () => real.readFile(p, ...a)));
  fsp.open = /** @type {any} */ (async (/** @type {any} */ p, /** @type {any[]} */ ...a) => {
    const h = /** @type {any} */ (await real.open(p, ...a));
    const named = String(p).replace(/\.[0-9a-f]{8}\.tmp$/, "");
    const [writeSome, readSome] = [h.write, h.read];
    // A write through a handle is told the bytes it writes (its buffer from `offset`, `length` of them), and answers as
    // the handle does, whatever `write` answers.
    h.write = async (/** @type {any} */ d, /** @type {number} */ offset = 0, /** @type {number} */ length = d.length - offset, /** @type {any[]} */ ...b) => {
      /** @type {any} */
      let wrote;
      await write(named, Buffer.from(d).subarray(offset, offset + length), async () => (wrote = await writeSome.call(h, d, offset, length, ...b)));
      return wrote;
    };
    h.read = (/** @type {any[]} */ ...b) => read(named, () => readSome.apply(h, b));
    return h;
  });
  syncBuiltinESMExports();
  return () => {
    Object.assign(fsp, real);
    syncBuiltinESMExports();
  };
};

/**
 * A busy disk for the files `held` picks. The first write of one is held, both ways a hand may make it: off the thread
 * until `release`, with the thread's own call for HOLD_MS, the thread waiting. `onHold` is told as that hold begins.
 * Each write of one is counted as it is asked and its text noted as it lands, and each read of one counted as it is
 * asked. `emptyFirst`: the held write empties the file before its hold, as a write the disk has begun leaves it.
 * `holdRead`: the first read of one is held instead, before it reads, and no write. Undone by `undo`.
 * @param {(path: string) => boolean} held @param {{ onHold?: () => void, emptyFirst?: boolean, holdRead?: boolean }} [o]
 */
const busyDisk = (held, { onHold = () => {}, emptyFirst = false, holdRead = false } = {}) => {
  const real = { writeFileSync: fs.writeFileSync, writeFile: fsp.writeFile };
  const open = gate();
  const state = { held: false, asked: 0, reads: 0, landed: /** @type {string[]} */ ([]) };
  const picked = (/** @type {any} */ p) => typeof p === "string" && held(p);
  fs.writeFileSync = /** @type {any} */ ((/** @type {any} */ p, /** @type {any} */ d, /** @type {any[]} */ ...a) => {
    if (picked(p)) {
      state.asked++;
      if (!holdRead && !state.held) {
        state.held = true;
        onHold();
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, HOLD_MS);
      }
    }
    real.writeFileSync(p, d, ...a);
    if (picked(p)) state.landed.push(String(d));
  });
  const undo = throughDisk({
    write: async (p, d, go) => {
      if (picked(p)) {
        state.asked++;
        if (!holdRead && !state.held) {
          state.held = true;
          onHold();
          if (emptyFirst) await real.writeFile(p, "");
          await open.promise;
        }
      }
      await go();
      if (picked(p)) state.landed.push(String(d));
    },
    read: async (p, go) => {
      if (picked(p)) {
        state.reads++;
        if (holdRead && !state.held) {
          state.held = true;
          onHold();
          await open.promise;
        }
      }
      return go();
    },
  });
  syncBuiltinESMExports();
  return {
    state,
    release: () => open.open(),
    undo() {
      open.open();
      fs.writeFileSync = real.writeFileSync;
      undo();
    },
  };
};

/**
 * `cond` given until it holds or `ms` (scaled) pass: a step the code under test may take, or never take, as it should.
 * @param {() => boolean} cond @param {number} ms
 */
const awhile = async (cond, ms) => {
  const by = Date.now() + scaledMs(ms);
  while (!cond() && Date.now() < by) await new Promise((r) => setTimeout(r, 5));
};

/**
 * A call whose write `disk` holds, and a timer of TIMER_MS set as the hold begins: → how long after it was set the
 * timer fired, and whether the call had answered by then. The hold is let go once the timer has fired; the call's
 * answer is `answer`.
 * @param {(onHold: () => void) => ReturnType<typeof busyDisk>} hold @param {() => Promise<any>} call
 */
const timedThroughHold = async (hold, call) => {
  const t = { set: 0, fired: 0 };
  const disk = hold(() => {
    t.set = performance.now();
    setTimeout(() => (t.fired = performance.now()), TIMER_MS);
  });
  let answered = false;
  try {
    const answer = call().then((r) => ((answered = true), r));
    await until(() => t.fired, "the timer set as the write was held");
    const seen = { answered, firedMs: Math.round(t.fired - t.set) };
    disk.release();
    return { ...seen, answer: await answer };
  } finally {
    disk.undo();
  }
};

// (fails before: yes — write and edit wrote the file with writeFileSync: the held write kept the thread HOLD_MS, the
// timer fired after the call had answered, about 1000 ms late)
test("a write and an edit whose disk step is held leave the thread free: a timer set as the write is held fires on time, the call still waiting", async () => {
  for (const [name, input] of /** @type {[string, any][]} */ ([
    ["write", { path: "w.txt", content: "new" }],
    ["edit", { path: "e.txt", edits: [{ oldText: "old", newText: "new" }] }],
  ])) {
    const file = join(dir, input.path);
    writeFileSync(file, "old");
    const got = await timedThroughHold(
      (onHold) => busyDisk((p) => p === file, { onHold }),
      () => runHand(name, input, { root: dir }),
    );
    assert.equal(got.answered, false, `${name}: still held as the timer fired`);
    assert.ok(got.firedMs < HOLD_MS, `${name}: the ${TIMER_MS} ms timer fired after ${got.firedMs} ms`);
    assert.match(String(got.answer), name === "write" ? /^Successfully wrote to w\.txt \(3 bytes\)$/ : /^Successfully replaced 1 block in e\.txt$/);
    assert.equal(readFileSync(file, "utf8"), "new", name);
  }
});

// (fails before: yes — a command's output the line cap cut, not the byte budget, was written to its file with
// writeFileSync: the thread waited out the held write)
test("a command's whole output, kept by the line cap, goes to its file off the thread", async () => {
  const got = await timedThroughHold(
    (onHold) => busyDisk((p) => /filament-bash-[0-9a-z]+-[0-9a-z]+\.log$/.test(p), { onHold }),
    () => runHand("bash", { command: `node -e "for(let i=0;i<2500;i++)console.log(i)"` }, { root: dir }),
  );
  assert.equal(got.answered, false, "still held as the timer fired");
  assert.ok(got.firedMs < HOLD_MS, `the ${TIMER_MS} ms timer fired after ${got.firedMs} ms`);
  const spill = /Full output \(first 5 MB, kept 30 minutes\): (.+)$/.exec(String(got.answer))?.[1];
  assert.ok(spill, String(got.answer).slice(-300));
  assert.equal(readFileSync(spill, "utf8").trim().split(/\r?\n/).length, 2500);
});

// (fails before: no — each edit ran in one go on the thread, and two never met. It guards the file's turn: checked by
// taking it out, where both edits read "a\nb\n" while the first one's write was held, the second landed "a\nB\n" and the
// first then landed "A\nb\n" over it)
test("two edits of one file asked at once both land, in the order asked, and neither loses the other's change", async () => {
  const file = join(dir, "both.txt");
  writeFileSync(file, "a\nb\n");
  const seen = new Map();
  const disk = busyDisk((p) => p === file);
  try {
    const one = runHand("edit", { path: "both.txt", edits: [{ oldText: "a", newText: "A" }] }, { root: dir, seen });
    const two = runHand("edit", { path: "both.txt", edits: [{ oldText: "b", newText: "B" }] }, { root: dir, seen });
    await until(() => disk.state.held, "a write of the file under way");
    // Where nothing keeps it out, the other edit reads the file meanwhile: it is given the moment to.
    await awhile(() => disk.state.reads >= 2, 300);
    disk.release();
    assert.deepEqual(await Promise.all([one, two]), ["Successfully replaced 1 block in both.txt", "Successfully replaced 1 block in both.txt"]);
    assert.deepEqual(disk.state.landed, ["A\nb\n", "A\nB\n"], "the first asked landed first, and the second on it");
  } finally {
    disk.undo();
  }
  assert.equal(readFileSync(file, "utf8"), "A\nB\n");
  // The agent's sighting is of the file as its second edit left it: a write may follow it.
  assert.match(String(await runHand("write", { path: "both.txt", content: "x" }, { root: dir, seen })), /^Successfully wrote/);
});

// (fails before: no — the edit ran in one go on the thread, so the write's look never came between its read and its
// write. It guards the file's turn: checked by taking it out, where the write looked while the edit's write was held,
// found the file as its agent had read it, wrote "rewritten" and said so, and the edit then landed over it)
test("a write's guard looks once an edit of the file under way has landed: a write over that edit is refused, not landed and lost", async () => {
  const file = join(dir, "guarded.txt");
  writeFileSync(file, "old\n");
  /** @type {Map<string, any>} */
  const writer = new Map();
  await runHand("read", { path: "guarded.txt" }, { root: dir, seen: writer });
  const disk = busyDisk((p) => p === file);
  try {
    const edit = runHand("edit", { path: "guarded.txt", edits: [{ oldText: "old", newText: "edited" }] }, { root: dir, seen: new Map() });
    await until(() => disk.state.held, "the edit's write under way");
    const refused = assert.rejects(runHand("write", { path: "guarded.txt", content: "rewritten\n" }, { root: dir, seen: writer }), /guarded\.txt changed since you last read it/);
    // Where nothing keeps it out, the write looks at the file and writes it meanwhile: it is given the moment to.
    await awhile(() => disk.state.asked >= 2, 300);
    disk.release();
    assert.equal(await edit, "Successfully replaced 1 block in guarded.txt");
    await refused;
  } finally {
    disk.undo();
  }
  assert.equal(readFileSync(file, "utf8"), "edited\n");
});

// (fails before: yes, but only as its hold reaches a write made off the thread: the write made in one go had ended
// before the read began. What it guards is the read's place in the file's turn: checked by taking the read's turn out,
// where the read answered while the write was held, with "[filling.txt is empty.]")
test("a read of a file whose write is under way waits for it, and reads the file it made whole", async () => {
  const file = join(dir, "filling.txt");
  writeFileSync(file, "before\n");
  const disk = busyDisk((p) => p === file, { emptyFirst: true });
  try {
    const write = runHand("write", { path: "filling.txt", content: "one\ntwo\n" }, { root: dir });
    await until(() => disk.state.held, "the write under way");
    let readAnswered = false;
    const read = runHand("read", { path: "filling.txt" }, { root: dir }).then((r) => ((readAnswered = true), r));
    await awhile(() => readAnswered, 300);
    assert.equal(readAnswered, false, "the read waits while the write is held");
    disk.release();
    assert.equal(await write, "Successfully wrote to filling.txt (8 bytes)");
    assert.equal(await read, "     1\tone\n     2\ttwo");
  } finally {
    disk.undo();
  }
});

// (fails before: yes — the read only waited for a write already under way as it began: a write asked while the read's
// bytes were being read went ahead and landed "new\n", and the held read then had the new text, not the one it began on)
test("a write asked while a read takes the file's bytes waits for them: the read has the old text whole, the write lands after", async () => {
  const file = join(dir, "reading.txt");
  writeFileSync(file, "old one\nold two\n");
  const disk = busyDisk((p) => p === file, { holdRead: true });
  try {
    const read = runHand("read", { path: "reading.txt" }, { root: dir });
    await until(() => disk.state.held, "the read's bytes being read");
    const write = runHand("write", { path: "reading.txt", content: "new\n" }, { root: dir });
    // Where nothing keeps it out, the write lands meanwhile: it is given the moment to.
    await awhile(() => disk.state.landed.length > 0, 300);
    assert.deepEqual(disk.state.landed, [], "no write lands while the read takes the bytes");
    disk.release();
    assert.equal(await read, "     1\told one\n     2\told two");
    assert.equal(await write, "Successfully wrote to reading.txt (4 bytes)");
  } finally {
    disk.undo();
  }
  assert.equal(readFileSync(file, "utf8"), "new\n");
});

// (fails before: yes — read's sighting took the file's size and time after its bytes: the other writer's change, landed
// between them, stood in the sighting beside the bytes from before it, and the agent's write went over the change)
test("a file another writer changes as read takes its bytes: the agent's sighting is older than the change, and its write is refused", async () => {
  const file = join(dir, "moved.txt");
  writeFileSync(file, "seen\n");
  const seen = new Map();
  const real = fsp.readFile;
  let changed = false;
  // Another writer, outside Filament, changes the file just after the read has its bytes.
  fsp.readFile = /** @type {any} */ (async (/** @type {any} */ p, /** @type {any[]} */ ...a) => {
    const got = await real(p, ...a);
    if (p === file && !changed) {
      changed = true;
      writeFileSync(file, "changed by another\n");
    }
    return got;
  });
  syncBuiltinESMExports();
  try {
    assert.equal(await runHand("read", { path: "moved.txt" }, { root: dir, seen }), "     1\tseen");
  } finally {
    fsp.readFile = real;
    syncBuiltinESMExports();
  }
  assert.equal(changed, true);
  await assert.rejects(runHand("write", { path: "moved.txt", content: "mine\n" }, { root: dir, seen }), /moved\.txt changed since you last read it/);
  assert.equal(readFileSync(file, "utf8"), "changed by another\n");
});

// (fails before: yes — an agent's own write through Filament (ACP's fs/write_text_file, the MCP server's Write, Cursor's)
// took no turn: the write tool's call, asked after it, landed "the tool's" first, and the held agent's write then
// landed over it)
test("an agent's own write through Filament and a write tool call on one file land in the order asked", async () => {
  const file = join(dir, "agent.txt");
  writeFileSync(file, "start\n");
  const disk = busyDisk((p) => p === file);
  try {
    const agent = new LocalHands().writeTextFile({ path: file, content: "the agent's\n" });
    await until(() => disk.state.held, "the agent's write under way");
    const tool = runHand("write", { path: "agent.txt", content: "the tool's\n" }, { root: dir });
    // Where nothing keeps it out, the tool's write lands meanwhile: it is given the moment to.
    await awhile(() => disk.state.landed.length > 0, 300);
    disk.release();
    assert.equal(await agent, null);
    assert.equal(await tool, "Successfully wrote to agent.txt (11 bytes)");
    assert.deepEqual(disk.state.landed, ["the agent's\n", "the tool's\n"]);
  } finally {
    disk.undo();
  }
  assert.equal(readFileSync(file, "utf8"), "the tool's\n");
});

/** A folder `real` in the test's folder, and a junction `link` to it (no admin asked on Windows; a link elsewhere). */
const junctioned = (/** @type {string} */ name) => {
  const real = join(dir, `${name}-real`);
  const link = join(dir, `${name}-link`);
  mkdirSync(real);
  symlinkSync(real, link, "junction");
  return { real, link };
};

// (fails before: yes — the turn was keyed by the path as written: the edit through the real folder took a turn of its
// own, read "a\nb\n" while the edit through the junction was held, landed "a\nB\n", and the first landed "A\nb\n" over it)
test("an edit through a junction and one through the folder it leads to are one file's: both land, in order", async () => {
  const { real, link } = junctioned("edit");
  writeFileSync(join(real, "j.txt"), "a\nb\n");
  const disk = busyDisk((p) => p === join(link, "j.txt") || p === join(real, "j.txt"));
  try {
    const one = runHand("edit", { path: "edit-link/j.txt", edits: [{ oldText: "a", newText: "A" }] }, { root: dir });
    await until(() => disk.state.held, "the edit through the junction under way");
    const two = runHand("edit", { path: "edit-real/j.txt", edits: [{ oldText: "b", newText: "B" }] }, { root: dir });
    // Where nothing keeps it out, the other edit reads the file meanwhile: it is given the moment to.
    await awhile(() => disk.state.reads >= 2, 300);
    disk.release();
    assert.deepEqual(await Promise.all([one, two]), ["Successfully replaced 1 block in edit-link/j.txt", "Successfully replaced 1 block in edit-real/j.txt"]);
    assert.deepEqual(disk.state.landed, ["A\nb\n", "A\nB\n"]);
  } finally {
    disk.undo();
  }
  assert.equal(readFileSync(join(real, "j.txt"), "utf8"), "A\nB\n");
});

// (fails before: yes — keyed by the path as written, the write through the real folder went ahead of the held one
// through the junction, and that one landed after it)
test("a file not yet made is keyed by its folder's real path: two writes of it, through a junction and not, land in order", async () => {
  const { real, link } = junctioned("new");
  const disk = busyDisk((p) => p === join(link, "n.txt") || p === join(real, "n.txt"));
  try {
    const one = runHand("write", { path: "new-link/n.txt", content: "first\n" }, { root: dir });
    await until(() => disk.state.held, "the write through the junction under way");
    const two = runHand("write", { path: "new-real/n.txt", content: "second\n" }, { root: dir });
    // Where nothing keeps it out, the other write lands meanwhile: it is given the moment to.
    await awhile(() => disk.state.landed.length > 0, 300);
    disk.release();
    await Promise.all([one, two]);
    assert.deepEqual(disk.state.landed, ["first\n", "second\n"]);
  } finally {
    disk.undo();
  }
  assert.equal(readFileSync(join(real, "n.txt"), "utf8"), "second\n");
});

// (fails before: yes — a write through a link to nothing yet was keyed by the link's own name, and the write of the file
// it leads to by that file's: that write went ahead of the held one through the link, which then landed over it)
test("a write through a link to nothing yet and one of the file it leads to are one file's: both land, in order", { skip: !fileLinks && "this machine makes no link to a file (Windows: neither Developer Mode nor an administrator)" }, async () => {
  const file = join(dir, "led-to.txt");
  symlinkSync(file, join(dir, "leads.txt"), "file");
  const disk = busyDisk((p) => p === file || p === join(dir, "leads.txt"));
  try {
    const one = runHand("write", { path: "leads.txt", content: "first\n" }, { root: dir });
    await until(() => disk.state.held, "the write through the link under way");
    const two = runHand("write", { path: "led-to.txt", content: "second\n" }, { root: dir });
    // Where nothing keeps it out, the other write lands meanwhile: it is given the moment to.
    await awhile(() => disk.state.landed.length > 0, 300);
    disk.release();
    await Promise.all([one, two]);
    assert.deepEqual(disk.state.landed, ["first\n", "second\n"]);
  } finally {
    disk.undo();
  }
  assert.equal(readFileSync(file, "utf8"), "second\n");
});

// (fails before: yes — the sighting a write or an edit left took the file's size and time after it, whatever wrote
// them: another writer's text, landed between the write and that look, stood in the sighting beside the bytes the
// agent wrote, and its next write went over that text)
test("a write's or an edit's sighting is kept only where the file is the length just written: another writer's change between them asks for a read", async () => {
  for (const [name, input] of /** @type {[string, any][]} */ ([
    ["write", { path: "after-w.txt", content: "mine\n" }],
    ["edit", { path: "after-e.txt", edits: [{ oldText: "old", newText: "mine" }] }],
  ])) {
    const file = join(dir, input.path);
    writeFileSync(file, "old\n");
    const seen = new Map();
    await runHand("read", { path: input.path }, { root: dir, seen });
    const realStat = fsp.stat;
    let wrote = false;
    let other = false;
    // Another writer, outside Filament, changes the file once the call's write has landed, before its look at it.
    const undo = throughDisk({
      write: async (p, _d, go) => {
        await go();
        if (p === file) wrote = true;
      },
    });
    fsp.stat = /** @type {any} */ (async (/** @type {any} */ p, /** @type {any[]} */ ...a) => {
      if (p === file && wrote && !other) {
        other = true;
        writeFileSync(file, "another writer's text\n");
      }
      return realStat(p, ...a);
    });
    syncBuiltinESMExports();
    try {
      assert.match(String(await runHand(name, input, { root: dir, seen })), /^Successfully /, name);
    } finally {
      fsp.stat = realStat;
      undo();
    }
    assert.equal(other, true, `${name}: the other writer came between`);
    await assert.rejects(runHand("write", { path: input.path, content: "again\n" }, { root: dir, seen }), /read it first/, name);
    assert.equal(readFileSync(file, "utf8"), "another writer's text\n", name);
  }
});

// (fails before: yes — the check read the file the write had half made: the watching agent and the writing one were each
// told a change whose text was the write's first half, and a coding agent's look kept a sighting of that half)
test("a change check passes over a file Filament is writing: no half-written text is told, and the check after the write lands tells it as today", async () => {
  const file = join(dir, "watched.txt");
  const before = "one\ntwo\nthree\n";
  const full = "ONE\nTWO\nTHREE\nFOUR\n";
  writeFileSync(file, before);
  /** @type {Map<string, any>} */
  const writer = new Map();
  /** @type {Map<string, any>} */
  const watcher = new Map();
  for (const seen of [writer, watcher]) await runHand("read", { path: "watched.txt" }, { root: dir, seen });
  const real = fsp.writeFile;
  const open = gate();
  let midway = false;
  // The write held with its first half on the disk, as a disk holds a write it has begun.
  const undo = throughDisk({
    write: async (p, d, go) => {
      if (p === file && !midway) {
        midway = true;
        await real(p, String(d).slice(0, 8));
        await open.promise;
      }
      return go();
    },
  });
  try {
    const write = runHand("write", { path: "watched.txt", content: full }, { root: dir, seen: writer });
    await until(() => midway && readFileSync(file, "utf8") === full.slice(0, 8), "half the write on the disk");
    assert.deepEqual(await changedSightings(watcher), [], "the watching agent is told nothing of the half");
    assert.deepEqual(await changedSightings(writer), [], "nor is the writing one");
    assert.equal(await sightFile(new Map(), file), false, "a coding agent's look keeps no sighting of the half");
    open.open();
    assert.equal(await write, `Successfully wrote to watched.txt (${full.length} bytes)`);
  } finally {
    open.open();
    undo();
  }
  // Once it has landed, as today: the writer's own write moved its sighting, so it is told nothing; the other agent is
  // told the change, the write's whole text.
  assert.deepEqual(await changedSightings(writer), []);
  assert.deepEqual((await changedSightings(watcher)).map((c) => [c.was, c.now]), [[before, full]]);
});
