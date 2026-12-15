// @ts-check
// Vendors the marks the left bar and Now show for whose model a chat or a sub-agent runs on (ui-marks, 12-01): the
// one-tone marks of @lobehub/icons-static-svg, LobeHub's, MIT, at the exact version below — each maker's path data
// taken from its icon into `src/ui/harness/vendor/makers/marks.mjs`, and the package's licence beside it (the package
// ships no LICENSE file: the one written here is the MIT licence its package.json names, under the copyright line its
// README says). Each icon is checked to be what the page draws: a 24×24 view, filled even-odd in the current colour,
// holding paths alone, whose data are path commands and numbers — so the module is inert markup the page may set.
// The served page never reads node_modules. Installs the package into a temporary folder of its own (never the
// project's node_modules), or reads an install already made: `node scripts/vendor-makers.mjs [--from <folder>]`.
import { removeTreeSync } from "../src/files/remove-tree.js";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "src", "ui", "harness", "vendor", "makers");

const PACKAGE = "@lobehub/icons-static-svg";
const VERSION = "1.107.0";
/** The copyright line its README says, which its licence carries. */
const COPYRIGHT = "Copyright (c) 2023 LobeHub";
/**
 * Each maker the page knows (ui/harness/lib/families.js `vendorOf`'s keys) and the icon that is its mark. Anthropic's is
 * Claude's spark: its "A\" letterform reads like the letter in a frame of a maker Filament has no mark of.
 */
const ICONS = Object.freeze({
  anthropic: "claude",
  openai: "openai",
  xai: "xai",
  google: "google",
  moonshot: "moonshot",
  zhipu: "zai",
  qwen: "qwen",
  deepseek: "deepseek",
  cursor: "cursor",
  nvidia: "nvidia",
  meta: "meta",
  mistral: "mistral",
  minimax: "minimax",
});

const fromAt = process.argv.indexOf("--from");
const named = fromAt < 0 ? "" : String(process.argv[fromAt + 1] || "");
if (fromAt >= 0 && (!named || named.startsWith("--"))) {
  console.error("usage: node scripts/vendor-makers.mjs [--from <folder>] — --from names the folder whose node_modules holds the package");
  process.exit(2);
}
const made = fromAt < 0 ? mkdtempSync(join(tmpdir(), "filament-makers-")) : null;
const from = made || named;
if (made) {
  writeFileSync(join(made, "package.json"), JSON.stringify({ name: "filament-makers", private: true }));
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  execFileSync(npm, ["install", "--no-audit", "--no-fund", "--ignore-scripts", `${PACKAGE}@${VERSION}`], { cwd: made, stdio: "inherit", shell: process.platform === "win32" });
}
const pkg = join(from, "node_modules", ...PACKAGE.split("/"));
const had = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
if (had.version !== VERSION) throw new Error(`${PACKAGE} is ${had.version} in ${pkg}, and Filament vendors ${VERSION}`);
if (had.license !== "MIT") throw new Error(`${PACKAGE} ${VERSION} says its licence is ${had.license}, not MIT`);
const readme = readFileSync(join(pkg, "README.md"), "utf8");
if (!/Copyright © 2023 \[LobeHub\]/.test(readme) || !/\[MIT\]\(\.\/LICENSE\) licensed/.test(readme)) throw new Error(`${PACKAGE}'s README no longer says ${COPYRIGHT} under the MIT licence`);

const OPEN = /^<svg [^>]*\bviewBox="0 0 24 24"[^>]*>/;
const PATH = /<path(?: clip-rule="evenodd")? d="([^"]+)"><\/path>/g;
const DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/;
/**
 * One icon's paths, each checked: a 24×24 view filled even-odd in the current colour, with a title and paths alone.
 * @param {string} icon @returns {string[]}
 */
function pathsOf(icon) {
  const svg = readFileSync(join(pkg, "icons", `${icon}.svg`), "utf8").trim();
  const open = OPEN.exec(svg)?.[0] || "";
  if (!open || !open.includes('fill="currentColor"') || !open.includes('fill-rule="evenodd"')) throw new Error(`${icon}.svg is not a 24×24 one-tone icon filled even-odd`);
  const body = svg.slice(open.length).replace(/<\/svg>$/, "").replace(/^<title>[^<]*<\/title>/, "");
  const paths = [...body.matchAll(PATH)].map((m) => m[1]);
  if (!paths.length || body.replace(PATH, "") !== "") throw new Error(`${icon}.svg holds more than a title and paths`);
  for (const d of paths) if (!DATA.test(d)) throw new Error(`${icon}.svg has path data that is not commands and numbers`);
  return paths;
}

const marks = Object.entries(ICONS).map(([maker, icon]) => `  ${maker}: ${JSON.stringify(pathsOf(icon))},`);
removeTreeSync(out);
mkdirSync(out, { recursive: true });
writeFileSync(
  join(out, "marks.mjs"),
  `// Written by scripts/vendor-makers.mjs from ${PACKAGE} ${VERSION} (${had.homepage}), MIT, ${COPYRIGHT}: see
// LICENSE beside this file. Each mark is its company's trademark, shown only to say whose model a chat runs on.
/** Each maker's one-tone mark: the path data of a 24×24 view, filled even-odd in the current colour. */
export const MARKS = Object.freeze({
${marks.join("\n")}
});
`,
);
writeFileSync(
  join(out, "LICENSE"),
  `MIT License

${COPYRIGHT}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

The marks are the trademarks of their companies (Anthropic, OpenAI, xAI, Google,
Moonshot AI, Z.ai, Alibaba Cloud's Qwen, DeepSeek, Cursor, NVIDIA, Meta, Mistral AI,
MiniMax), used only to say whose model is meant.
`,
);
if (made) removeTreeSync(made);
console.log(`${PACKAGE} ${VERSION} → ${out} (${Object.keys(ICONS).length} marks)`);
