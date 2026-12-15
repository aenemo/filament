# File operations

Shared by services and adapters. Cleanup must inspect links before opening directories, including the starting
path. Git may remove a worktree record only after its working folder is gone.

| File | Purpose |
| --- | --- |
| `files/copy-tree.js` | `copyTreeSync` requires each caller to skip links, preserve them as links or copy internal targets as plain files. A filter also applies to resolved paths. The destination must be new or empty. |
| `files/plain-path.js` | `plainPath` checks the path before a copy or a sweep. `checkParent` verifies queued deletions still reach the same physical parent. |
| `files/remove-tree.js` | `removeTree` and `removeTreeSync` unlink junctions and symlinks without traversing them. Async retries wait at most delayMs × tries × (tries + 1) / 2 in total. Sync cleanup takes one pass. `tryRemoveTreeSync` reports failure for deferred cleanup. `removeFileSync` and `removeEmptyDirSync` never recurse. |
