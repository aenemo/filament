// @ts-check
// The packed app's entries made one file each (scripts/bundle-entries.mjs, electron-builder's afterPack): the owner's
// starts of 12-10 and 12-11 spent 6 to 7 s opening the server's 627 modules, each scanned by Windows Defender after its
// signatures changed. A bundle must run as the modules did: each finds its own files by its own import.meta.url, a
// module that runs as a program of its own does not run inside the bundle, a class keeps its name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { bundleEntries } from "../scripts/bundle-entries.mjs";
import { removeTreeSync } from "../src/files/remove-tree.js";
import { SELF, selfEnv } from "./helpers/runtime.js";

/** An app's folder of modules, as electron-builder packs it: written, then bundled in place. @param {Record<string, string>} files */
function appOf(files) {
  const appDir = mkdtempSync(join(tmpdir(), "fl-bundle-"));
  writeFileSync(join(appDir, "package.json"), JSON.stringify({ name: "app", version: "1.2.3", type: "module" }));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(appDir, path)), { recursive: true });
    writeFileSync(join(appDir, path), text);
  }
  return appDir;
}

// (fails before: yes — esbuild alone gives every module the bundle's import.meta.url, and the server read
// <app>/src/H:/…/package.json and stopped at its first line)
test("each module of a bundled entry finds its own files, and one that runs as a program stays still inside it", async () => {
  const appDir = appOf({
    "bin/cli.js": [
      `import { readFileSync } from "node:fs";`,
      `import { version, docs, Named } from "../src/deep/place.js";`,
      `import "../src/relay.js";`,
      `const own = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;`,
      `const later = await import("../src/later.js");`,
      `console.log(JSON.stringify({ own, version, docs, named: Named.name, later: later.word() }));`,
    ].join("\n"),
    "src/deep/place.js": [
      `import { readFileSync } from "node:fs";`,
      `import { fileURLToPath } from "node:url";`,
      `export const version = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;`,
      `export const docs = readFileSync(fileURLToPath(new URL("../../docs/a.md", import.meta.url)), "utf8").trim();`,
      // Two modules with a class of the same name: esbuild renames one, and its name must stay its own.
      `export class Named {}`,
    ].join("\n"),
    "src/other.js": `export class Named {}\n`,
    "src/later.js": `import { Named } from "./other.js";\nexport const word = () => Named.name + " later";\n`,
    "src/relay.js": [
      `import { pathToFileURL } from "node:url";`,
      `if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log("RELAY RAN");`,
    ].join("\n"),
    "docs/a.md": "the docs\n",
  });
  try {
    const built = await bundleEntries({ appDir, entries: ["bin/cli.js"] });
    assert.equal(built.length, 1);
    assert.equal(built[0].modules, 5, "the entry and its four modules in one file");
    assert.doesNotMatch(readFileSync(join(appDir, "bin", "cli.js"), "utf8"), /from "\.\.\/src\//, "no module of its own left as an import");
    const r = spawnSync(SELF, [join(appDir, "bin", "cli.js")], { env: selfEnv(), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout.trim()), { own: "1.2.3", version: "1.2.3", docs: "the docs", named: "Named", later: "Named later" });
    assert.doesNotMatch(r.stdout, /RELAY RAN/, "a module that runs as a program of its own runs only as one");
    const relay = spawnSync(SELF, [join(appDir, "src", "relay.js")], { env: selfEnv(), encoding: "utf8" });
    assert.match(relay.stdout, /RELAY RAN/, "and its own file, left beside the bundle, still runs as one");
  } finally {
    removeTreeSync(appDir);
  }
});

// (fails before: yes — the reviewer's find of 12-11: esbuild names modules by their real path, and an app reached
// through a link — a Mac's tmpdir under /var, /private/var's — had none of its modules given its own place)
test("an app reached through a link keeps each module's own place", async () => {
  const appDir = appOf({
    "bin/cli.js": `import { version } from "../src/deep/v.js";\nconsole.log(version);\n`,
    "src/deep/v.js": `import { readFileSync } from "node:fs";\nexport const version = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;\n`,
  });
  const link = join(mkdtempSync(join(tmpdir(), "fl-bundle-link-")), "app");
  try {
    symlinkSync(appDir, link, process.platform === "win32" ? "junction" : "dir");
    await bundleEntries({ appDir: link, entries: ["bin/cli.js"] });
    const r = spawnSync(SELF, [join(link, "bin", "cli.js")], { env: selfEnv(), encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), "1.2.3");
  } finally {
    // The link alone, never what it leads to: a junction goes as an empty folder does.
    try {
      if (process.platform === "win32") rmdirSync(link);
      else unlinkSync(link);
    } catch {}
    removeTreeSync(dirname(link));
    removeTreeSync(appDir);
  }
});

test("a module that reads import.meta.dirname stops the build, in words, and nothing is written", async () => {
  const entry = `import { here } from "../src/dir.js";\nconsole.log(here);\n`;
  const appDir = appOf({ "bin/cli.js": entry, "src/dir.js": `export const here = import.meta.dirname;\n` });
  try {
    await assert.rejects(bundleEntries({ appDir, entries: ["bin/cli.js"] }), /src[\\/]dir\.js reads import\.meta\.dirname/);
    assert.equal(readFileSync(join(appDir, "bin", "cli.js"), "utf8"), entry, "the entry as it was");
  } finally {
    removeTreeSync(appDir);
  }
});
