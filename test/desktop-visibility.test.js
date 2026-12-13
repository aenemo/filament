// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { watchDesktops } from "../desktop/lib/visibility.js";

const kde = { DISPLAY: ":1", XDG_SESSION_TYPE: "x11", XDG_CURRENT_DESKTOP: "KDE" };
const current = (n) => `_NET_CURRENT_DESKTOP(CARDINAL) = ${n}\n`;
const placed = (n) => `_NET_WM_DESKTOP(CARDINAL) = ${n}\n`;
const pid = `_NET_WM_PID(CARDINAL) = ${process.pid}\n`;
const manager = "_NET_SUPPORTING_WM_CHECK(WINDOW): window id # 0x40000f\n";
function page() {
  /** @type {boolean[]} */
  const states = [];
  return Object.assign(new EventEmitter(), {
    states, isDestroyed: () => false,
    send(channel, value) {
      assert.equal(channel, "filament:other-desktop");
      states.push(value);
    },
  });
}
function host(id) {
  const handle = Buffer.alloc(8);
  handle.writeUInt32LE(id);
  return Object.assign(new EventEmitter(), { webContents: page(), getNativeWindowHandle: () => handle });
}
function child() {
  return Object.assign(new EventEmitter(), { stdout: new PassThrough(), killed: false, kill() { this.killed = true; } });
}
function rig() {
  /** @type {Map<string, ReturnType<typeof child>>} */
  const children = new Map();
  const watch = watchDesktops({
    platform: "linux", env: kde,
    launch(file, args, options) {
      assert.equal(file, "/usr/bin/xprop");
      assert.ok(args.includes("-spy"));
      assert.equal(options.env?.LC_ALL, "C");
      const key = args.includes("-root") ? "root" : args[args.indexOf("-id") + 1];
      assert.ok(!children.has(key) || children.get(key)?.killed, "only one active subscription per target");
      const c = child();
      children.set(key, c);
      return c;
    },
  });
  const get = (/** @type {string} */ key) => {
    const c = children.get(key);
    assert.ok(c);
    return c;
  };
  return { watch, get, children };
}

test("KWin desktop changes reach the right window, its reloaded page and paired views, independent of focus", () => {
  const { watch, get, children } = rig();
  const a = host(42), b = host(64);
  const attach = watch(a);
  watch(b);
  const root = get("root"), first = get("0x2a"), second = get("0x40");
  assert.equal(children.size, 3);
  first.stdout.write("_NET_WM_DESKTOP:  not found.\n" + pid);
  second.stdout.write(placed(1) + pid);
  root.stdout.write(current(0) + manager);
  assert.deepEqual(b.webContents.states, [true]);
  first.stdout.write(placed(0));
  a.emit("blur");
  assert.deepEqual(a.webContents.states, []);
  root.stdout.write("_NET_CURRENT_");
  root.stdout.write("DESKTOP(CARDINAL) = 1\n" + current(1));
  assert.deepEqual(a.webContents.states, [true]);
  assert.deepEqual(b.webContents.states, [true, false]);
  const view = page();
  attach(view);
  view.emit("dom-ready");
  a.webContents.emit("dom-ready");
  assert.deepEqual(view.states, [true]);
  assert.deepEqual(a.webContents.states, [true, true]);
  first.stdout.write(placed(4294967295));
  assert.deepEqual(view.states, [true, false]);
  view.emit("destroyed");
  root.stdout.write(current(0));
  first.stdout.write(placed(1));
  assert.deepEqual(view.states, [true, false]);
  assert.deepEqual(a.webContents.states, [true, true, false, true]);
  a.emit("closed");
  assert.ok(first.killed && !root.killed);
  root.stdout.write(current(1));
  assert.equal(a.webContents.states.length, 4);
  assert.equal(b.webContents.states.at(-1), false);
  b.emit("closed");
  assert.ok(second.killed && root.killed);
});

test("only confirmed desktop and window readings hold motion, and a lost report releases it", () => {
  for (const lost of ["root", "0x2a", "manager"]) {
    const { watch, get } = rig();
    const w = host(42);
    watch(w);
    const root = get("root"), win = get("0x2a");
    root.stdout.write(current(0) + manager);
    win.stdout.write(placed(2) + "_NET_WM_PID(CARDINAL) = 0\n");
    assert.deepEqual(w.webContents.states, []);
    win.stdout.write(pid);
    win.stdout.write("_NET_WM_DESKTOP:  not found.\n");
    win.stdout.write(placed(2));
    root.stdout.write(current("unknown"));
    root.stdout.write(current(0));
    assert.deepEqual(w.webContents.states, [true, false, true, false, true]);
    if (lost === "manager") root.stdout.write(manager.replace("40000f", "600002"));
    else get(lost).emit(lost === "root" ? "exit" : "error", new Error("gone"));
    assert.equal(w.webContents.states.at(-1), false);
    root.stdout.write(current(1));
    win.stdout.write(placed(3));
    assert.equal(w.webContents.states.at(-1), false, "no late delivery from the old observer");
    if (lost !== "0x2a") {
      assert.notEqual(get("root"), root);
      get("root").stdout.write(manager.replace("40000f", "600002") + current(0));
      assert.equal(w.webContents.states.at(-1), false, "the previous window reading expired too");
    }
    assert.notEqual(get("0x2a"), win);
    get("0x2a").stdout.write(pid + placed(2));
    assert.equal(w.webContents.states.at(-1), true, "fresh reports restore the watch");
    w.emit("closed");
  }
});

test("no X query on other platforms, Wayland, unknown desktops or an invalid handle, and no dependency on xprop", () => {
  let calls = 0;
  const launch = () => { calls++; throw new Error("unavailable"); };
  for (const platform of /** @type {const} */ (["darwin", "win32"])) watchDesktops({ platform, env: kde, launch })(host(1));
  for (const env of [{}, { ...kde, WAYLAND_DISPLAY: "wayland-0" }, { ...kde, XDG_SESSION_TYPE: "wayland" }, { ...kde, XDG_CURRENT_DESKTOP: "i3" }]) {
    watchDesktops({ platform: "linux", env, launch })(host(1));
  }
  const watch = watchDesktops({ platform: "linux", env: kde, launch });
  watch(host(0));
  assert.equal(calls, 0);
  const w = host(42);
  watch(w)(page());
  assert.ok(calls > 0);
  assert.deepEqual(w.webContents.states, []);
  w.emit("closed");
});

test("a window mapped before KWin is ready gets a fresh reading once the manager appears", () => {
  const { watch, get } = rig();
  const w = host(42);
  watch(w);
  const first = get("root");
  first.stdout.write("_NET_SUPPORTING_WM_CHECK:  not found.\n" + current(1));
  get("0x2a").stdout.write(pid + placed(0));
  assert.deepEqual(w.webContents.states, []);
  first.stdout.write(manager);
  assert.ok(first.killed);
  get("root").stdout.write(manager + current(0));
  get("0x2a").stdout.write(pid + placed(0));
  assert.deepEqual(w.webContents.states, []);
  get("root").stdout.write(current(1));
  assert.deepEqual(w.webContents.states, [true]);
  get("root").emit("exit");
  assert.equal(w.webContents.states.at(-1), false);
  const fresh = get("root");
  fresh.emit("exit");
  assert.equal(get("root"), fresh, "a missing program does not trigger a retry loop");
  w.emit("closed");
});
