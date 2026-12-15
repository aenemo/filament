// @ts-check
// From the compaction captures in test/fixtures/agent-traits via node scripts/parity-retention.mjs --write.
// Before the agent reports a version (including Codex on first open), use its newest capture. Null means none qualified.
/** @type {Readonly<Record<string, readonly { version: string, channel: "developer" | "prompt" | "hook" | "renew" | null }[]>>} */
export const MEMORY_CHANNELS = Object.freeze({
  "antigravity-acp": [
    {
      "version": "1.5.29",
      "channel": "hook"
    }
  ],
  "claude-code": [
    {
      "version": "0.117.1",
      "channel": "prompt"
    }
  ],
  "codex": [
    {
      "version": "0.177.1",
      "channel": "developer"
    }
  ],
  "github-copilot-cli": [
    {
      "version": "1.0.114",
      "channel": "renew"
    }
  ]
});

/** @type {Readonly<Record<string, { emptyStart: boolean, blankSteer: boolean }>>} */
export const CODEX_WAKES = Object.freeze({
  "0.177.1": {
    "emptyStart": true,
    "blankSteer": true
  }
});
