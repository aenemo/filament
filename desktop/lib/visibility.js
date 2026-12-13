// @ts-check
// KWin on X11 can leave an entire desktop mapped. Chromium still calls its pages visible. Follow the two
// desktop numbers by PropertyNotify (xprop -spy), once for the display and once for each harness window.
// Only a confirmed mismatch stops animation. There is no change to a page's reads or its event feed.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const CURRENT = "_NET_CURRENT_DESKTOP";
const DESKTOP = "_NET_WM_DESKTOP";
const MANAGER = "_NET_SUPPORTING_WM_CHECK";
const PID = "_NET_WM_PID";

/** One CARDINAL. All desktops (0xffffffff), deleted and unrecognised properties all allow motion.
 * @param {string} line */
function numberOf(line) {
  const n = Number(/^[A-Z_]+\(CARDINAL\) = (\d+)$/.exec(line)?.[1]);
  return n < 0xffffffff ? n : null;
}

/** @typedef {{ stdout: import("node:stream").Readable, once: (event: string, fn: () => void) => unknown, kill: () => unknown }} Observer */
/** @typedef {{ on: Function, once: Function, isDestroyed: () => boolean, send: (channel: string, value: boolean) => void }} Page */
/** @typedef {{ webContents: Page, getNativeWindowHandle: () => Buffer, once: Function }} Host */
/**
 * @param {{platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv,
 *   launch?: (file: string, args: string[], opts: { env: NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "ignore"] }) => Observer}} [options]
 * @returns {(win: Host) => (contents: Page) => void} Attach the window, then any paired pages it holds.
 */
export function watchDesktops({ platform = process.platform, env = process.env, launch = spawn } = {}) {
  const ignore = () => {};
  const { DISPLAY, XAUTHORITY, HOME } = env;
  if (platform !== "linux" || !DISPLAY || env.XDG_SESSION_TYPE !== "x11" || env.WAYLAND_DISPLAY || !env.XDG_CURRENT_DESKTOP?.split(":").includes("KDE")) return () => ignore;

  /** @param {string[]} args @param {(line: string | null) => void} hear */
  function observe(args, hear) {
    let live = true;
    let reported = false;
    /** @type {Observer} */
    let child;
    try {
      child = launch("/usr/bin/xprop", ["-spy", "-len", "4", ...args], {
        env: { DISPLAY, XAUTHORITY, HOME, LC_ALL: "C" },
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      return ignore;
    }
    const stop = () => {
      if (!live) return;
      live = false;
      child.kill();
    };
    const lost = () => {
      if (!live) return;
      stop();
      if (reported) hear(null);
    };
    child.once("error", lost);
    child.once("exit", lost);
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      reported = true;
      if (live) hear(line);
    });
    lines.once("error", lost);
    lines.once("close", lost);
    return stop;
  }

  /** @type {Set<{ update: () => void, reopen: () => void }>} */
  const windows = new Set();
  /** @type {number | null} */
  let current = null;
  /** @type {string | null} */
  let manager = null;
  let stopRoot = ignore;

  // When KWin starts or changes, take both readings anew. Reopen a broken stream once, only if it
  // previously supplied data. A missing program or display must never turn into a polling loop.
  function openRoot(retry = true) {
    stopRoot();
    current = null;
    manager = null;
    for (const win of windows) win.reopen();
    let seen = false;
    stopRoot = observe(["-root", MANAGER, CURRENT], (line) => {
      if (line === null) {
        if (retry) return openRoot(false);
        current = manager = null;
      } else if (line.startsWith(CURRENT)) {
        current = numberOf(line);
      } else {
        const id = /^_NET_SUPPORTING_WM_CHECK\(WINDOW\): window id # (0x[\da-f]+)$/i.exec(line)?.[1];
        if (id && Number(id) && seen && id !== manager) return openRoot();
        manager = id && Number(id) ? id : null;
        seen = true;
      }
      for (const win of windows) win.update();
    });
  }

  return (win) => {
    const handle = win.getNativeWindowHandle();
    const id = handle.length >= 4 && handle.readUInt32LE(0);
    if (!id) return ignore;
    /** @type {Set<Page>} */
    const pages = new Set();
    let away = false;
    let own = false;
    /** @type {number | null} */
    let desktop = null;
    const tell = (/** @type {Page} */ page) => {
      try {
        if (!page.isDestroyed()) page.send("filament:other-desktop", away);
      } catch {} // A frame going away. Its replacement hears the state on dom-ready.
    };
    const attach = (/** @type {Page} */ page) => {
      pages.add(page);
      page.on("dom-ready", () => { if (away) tell(page); });
      page.once("destroyed", () => pages.delete(page));
    };
    const update = () => {
      const next = own && manager !== null && desktop !== null && current !== null && current !== desktop;
      if (next === away) return;
      away = next;
      for (const page of pages) tell(page);
    };
    let stop = ignore;
    function reopen(retry = true) {
      stop();
      own = false;
      desktop = null;
      update();
      stop = observe(["-id", "0x" + id.toString(16), DESKTOP, PID], (line) => {
        if (line === null && retry) return reopen(false);
        if (line?.startsWith(PID)) own = numberOf(line) === process.pid;
        else desktop = line ? numberOf(line) : null;
        update();
      });
    }
    attach(win.webContents);
    if (!windows.size) openRoot();
    const entry = { update, reopen };
    windows.add(entry);
    reopen();
    win.once("closed", () => {
      stop();
      pages.clear();
      windows.delete(entry);
      if (!windows.size) stopRoot();
    });
    return attach;
  };
}
