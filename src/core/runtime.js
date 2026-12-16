// @ts-check
// The runtime this process runs on, read once: Node, or the desktop app's Electron, whose executable is the app itself
// (HarnessV3-Native NA-D5). Every reader in src takes it as a value with this default, so a test sets either runtime
// without starting the app (a ratchet in test/ratchets.test.js keeps the process read here alone).

/** @typedef {{ electron: boolean, execPath: string }} Runtime */

/** @type {Readonly<Runtime>} */
export const RUNTIME = Object.freeze({ electron: !!process.versions.electron, execPath: process.execPath });
