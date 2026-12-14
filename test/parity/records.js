// @ts-check
// An agent's recorded traits as the parity harness reads them, from test/fixtures/agent-traits/<agent>@<version>.json
// (src/core/parity/traits.js keeps what of them is pure: their order, which holds at a version, one trait's value).
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { recordAt, versionOrder } from "../../src/core/parity/traits.js";

/** @typedef {import("../../src/core/parity/traits.js").TraitRecord} TraitRecord */

export const TRAITS_DIR = fileURLToPath(new URL("../fixtures/agent-traits/", import.meta.url));

/**
 * Every record kept for an agent, oldest version first.
 * @param {string} agent
 * @param {string} [dir]
 * @returns {TraitRecord[]}
 */
export function recordsOf(agent, dir = TRAITS_DIR) {
  if (!existsSync(dir)) return [];
  const records = readdirSync(dir)
    .filter((f) => f.startsWith(`${agent}@`) && f.endsWith(".json"))
    .map((f) => /** @type {TraitRecord & { partial?: boolean }} */ (JSON.parse(readFileSync(join(dir, f), "utf8"))))
    .sort((a, b) => versionOrder(a.version, b.version));
  // Inherit only while reading for parity. The shipped limits table reads the raw, measured records.
  for (const [i, record] of records.entries()) {
    if (i && record.partial) record.traits = { ...records[i - 1].traits, ...record.traits };
  }
  return records;
}

/**
 * An agent's traits at a version (core/parity/traits.js `recordAt`).
 * @param {string} agent
 * @param {string} [version] Left out: the newest kept.
 * @param {string} [dir]
 * @returns {TraitRecord | null}
 */
export const traitsOf = (agent, version, dir = TRAITS_DIR) => recordAt(recordsOf(agent, dir), version);
