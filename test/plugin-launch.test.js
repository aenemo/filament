// @ts-check
// (fails before: #31 — the picker and the launcher searched for different programs)
import assert from "node:assert/strict";
import { test } from "node:test";
import { pluginLaunch } from "../src/adapters/tools/plugin-launch.js";

const windows = { platform: "win32", root: "C:\\My Plugin", env: { Path: "C:\\tools", PATHEXT: ".EXE;.CMD" } };

test("Windows launcher checks use the child's PATH and extensions without changing arguments or the next server", () => {
  const args = ["two words", "a&b"];
  const isFile = (/** @type {string} */ p) => p === "C:\\Other Bin\\run.cmd";
  const spec = { command: "run", args, env: { PATH: "C:\\Other Bin" } };
  assert.deepEqual(pluginLaunch(spec, { ...windows, isFile }), { spec });
  const miss = pluginLaunch({ command: "run", args }, { ...windows, isFile });
  assert.equal(miss.readiness?.kind, "launcher");
  assert.match(miss.readiness?.words || "", /run was not found on PATH/);
  assert.equal(pluginLaunch({ command: "C:run" }, { ...windows, isFile }).readiness?.kind, "folder");
  const local = pluginLaunch({ command: ".\\bin\\run", cwd: "./work", args }, { ...windows,
    isDir: (p) => p === "C:\\My Plugin\\work", isFile: (p) => p === "C:\\My Plugin\\work\\bin\\run.cmd" });
  assert.deepEqual(local, { spec: { command: "C:\\My Plugin\\work\\bin\\run.cmd", cwd: "C:\\My Plugin\\work", args } });
});

test("a preview can verify a plugin-relative launcher, leaving other folders and setup values unexamined", () => {
  const preview = { ...windows, preview: true, isDir: () => assert.fail("folder lookup"), isFile: () => assert.fail("program lookup") };
  for (const spec of [
    { command: "./run", cwd: ".." }, { command: "./run", cwd: "D:\\tools" },
    { command: "\\\\host\\folder\\run" }, { command: "${user_config.launcher}" },
    { command: "run", env: { Path: "\\\\host\\tools" } }, { command: "./run", cwd: "C:relative" },
  ]) {
    assert.equal(pluginLaunch(spec, preview).readiness?.kind, "unknown");
  }
  assert.equal(pluginLaunch({ command: "./run" }, { ...preview, root: "" }).readiness?.kind, "unknown");
  const spec = { command: "${PLUGIN_ROOT}/bin/run.cmd", args: ["two words"] };
  const here = pluginLaunch(spec, { ...preview, isFile: (p) => p === "C:\\My Plugin\\bin\\run.cmd" });
  assert.equal(here.readiness, undefined);
  const otherFolder = pluginLaunch({ ...spec, cwd: "./work" }, { ...preview,
    isDir: (p) => p === "C:\\My Plugin\\work", isFile: (p) => p === here.spec.command });
  assert.equal(otherFolder.readiness, undefined);
  assert.equal(here.spec.command, "C:\\My Plugin\\bin\\run.cmd");
  assert.equal(pluginLaunch(spec, { ...preview, isFile: () => false }).readiness?.kind, "launcher");
});

test("portable plugin paths resolve on POSIX and Windows paths are identified before lookup", () => {
  const options = { platform: "linux", root: "/tmp/fixture", env: {}, isDir: (/** @type {string} */ p) => p === "/tmp/fixture/a folder",
    isFile: (/** @type {string} */ p) => p === "/tmp/fixture/a folder/launch" };
  const ok = pluginLaunch({ command: "./launch", cwd: "./a folder", args: ["one", "two words"] }, options);
  assert.deepEqual(ok, { spec: { command: "/tmp/fixture/a folder/launch", cwd: "/tmp/fixture/a folder", args: ["one", "two words"] } });
  for (const spec of [{ command: ".\\launch" }, { command: "./launch", cwd: "C:/work" }]) {
    assert.equal(pluginLaunch(spec, options).readiness?.kind, "platform");
  }
});

test("an explicit Desktop dependency is blocked before lookup, and a no-argument program stays unconfirmed", () => {
  const spec = { command: "node" };
  const host = pluginLaunch(spec, { ...windows, desktop: true, isFile: () => assert.fail("lookup") });
  assert.equal(host.readiness?.kind, "host");
  assert.equal(host.readiness?.blocked, true);
  const maybe = pluginLaunch(spec, { ...windows, isFile: () => true });
  assert.equal(maybe.readiness?.kind, "unknown");
  assert.equal(maybe.readiness?.blocked, false);
  const miss = pluginLaunch({ command: "/private/a_value", args: ["private words"] },
    { platform: "linux", env: {}, shown: { command: "${user_config.command}" }, isFile: () => false });
  assert.doesNotMatch(miss.readiness?.words || "", /private|a_value|user_config/);
});
