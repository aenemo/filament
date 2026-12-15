// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { KNOBS, flatten, unflatten, validateLayer } from "../src/services/session-settings.js";
import { invalidAt, ticks, wireChat } from "./helpers/loop-wire.js";

function choice(path, knob, root) {
  const sample = {
    "model.name": "brain-model", "model.thinking.keepInHistory": false, "model.meta": "reviewer", "model.window": 150000, "model.maxTokens": 8000, "model.thinking.budget": 4000,
    "loop.tools": { bash: false }, "loop.rules": [{ tool: "write", pattern: "*", verdict: "deny" }], "loop.addedFolders": [root], "loop.readerModel": "brain-reader",
    "subagents.pool": [{ model: "brain-reader" }], "subagents.byCard": { reviewer: [{ model: "brain-reader" }] }, "subagents.ask": ["reviewer"],
    "context.compaction.thresholdPercent": 80, "context.compaction.model": "brain-model", "memory.loads": ["README.md"], "instructions.files": ["GUIDE.md"],
    "instructions.userFiles": [join(root, "AGENTS.md")], "skills.on": [{ name: "filament-skill", enabled: false }],
    "hooks": [{ on: "pre-tool", command: "unavailable", enabled: false }], "plugins.mcp": [{ name: "sample", enabled: false }],
    "plugins.on": [{ id: "docs@local", enabled: false }], "lsp.servers": [{ name: "sample", command: "unavailable", extensionToLanguage: { ".example": "example" } }],
    "worktree.copy": ["tmp"], "privacy.redact": ["example"], "privacy.bashDeny": ["example"],
  };
  if (path in sample) return sample[path];
  if (knob.type === "bool") return !knob.default;
  if (knob.type === "enum") return knob.options.find(v => v !== knob.default);
  if (knob.type === "string") return "sample";
  if (knob.type === "number" || knob.type === "int") return knob.default === knob.min ? knob.min + 1 : knob.min;
  throw Error(path);
}

test("every chat setting rewrites the accepted prefix only when its bytes change", () => wireChat({ strict: true }, async chat => {
  const { archive, id, root } = chat;
  const base = flatten(archive.chainSettings(id));
  const prefix = b => JSON.stringify([b.system, b.tools]);
  let before = await chat.send("start");
  for (const [path, k] of Object.entries(KNOBS)) {
    const value = choice(path, k, root);
    assert.notDeepEqual(value, base[path], path);
    const changed = unflatten({ ...base, [path]: value });
    assert.deepEqual(validateLayer(changed, { at: "session" }).errors, [], path);
    for (const settings of [changed, unflatten(base)]) {
      assert.ok(archive.setChainSettings(id, settings));
      // An automatic account order requires a coding agent. No native model request can carry one.
      if (path === "model.accountPriority" && settings === changed) {
        const count = chat.rounds.length;
        await assert.rejects(chat.send("continue"), /Pick a local coding agent for automatic accounts/);
        assert.equal(chat.rounds.length, count);
        continue;
      }
      const after = await chat.send("continue", { sendAsIs: true });
      const check = ticks(chat).at(-1).promptChecks[0];
      const pin = archive.getChain(id).meta.loopPrefix;
      const event = check.changes.some(c => /^(system|tools)\./.test(c.at) && c.event === "settings");
      assert.equal(event, prefix(after) !== prefix(before), path);
      assert.ok(!check.unexplained && !pin.seen, path);
      assert.equal(invalidAt(after), -1, path);
      before = after;
    }
  }
}));
