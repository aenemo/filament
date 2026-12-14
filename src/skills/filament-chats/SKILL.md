---
name: filament-chats
description: Load it when the person asks how to start, steer, stop, undo or archive a chat, why the agent asks, what a command does, or how earlier turns are kept. It covers Filament's harness, its chat app: the left bar (Now, Pinned, Projects, the Library), starting a chat (the Start, Works in, worktrees, who runs it), the permission modes and their asks, the composer and every chat command, a running turn (steer, veto, stop, the queue, switching its model or effort), archiving and tidying, where a chat works (Changes, Outputs, the panes, moving to a worktree, rewind), and the context window and compaction.
---

# Chats in Filament's harness

Open the harness in the desktop app or a browser (`filament open`). Filament builds each request from the archived
transcript and the chat's settings.

## In six lines

1. The permission modes, by their labels and ids: **Read-only** (`read-only`), **Edit automatically** (`edit`, the
   default), **Ask before changes** (`ask`), **Full access** (`auto`). "Plan" and "Full control" are not modes.
2. A chat's mode is its own: the shield chip by the model, Ctrl+K (`ask`…), or `/set loop.permissions <mode>`. New
   chats start in Settings › Permissions › **New chats start in**.
3. Filament only reads git: it never commits, stages, pushes or merges. Commits are the person's (or the agent's,
   when asked).
4. `/rewind` (or Esc twice in an empty box) goes back to before a message: files, conversation, or both.
5. A message past the chat's context line waits for room: the card offers the ways to make it.
6. Read the instruments before guessing: the context ring, `/status`, `/cost`.

## The left bar

- **New chat** tops the bar. **Now** groups **Needs you** (asks, cards, chat errors, failures of agents the person
  started, retried or took over), **Working** (chats, rounds, agents) and **Done** (latest three, **Earlier**,
  **Clear**). Alt+N opens the first request. Handle your helpers’ failures yourself. Their cards scroll with the chat.
  Rows only open items. Active
  agents’ marks spin. Chats keep project marks and count once with their threads at the highest priority.
  Collapse **Now** to a count across reloads. Idle reads “Nothing running · 2 finished today”.
- **Pinned**, then **Projects** (the **+** adds one; the filter groups by project or time: *Now on top*, *Show
  archived*, *Rounds and agents*). Rows show the model maker’s mark (Claude’s spark, a framed initial if no mark,
  chat glyph if unknown). A ring spins during turns. The dot is orange when waiting for you, red on failure,
  blue with a bold name when newly finished. Hover to **Pin**. A lead shows its thread count and marks.
  Use its chevron or → to open, ← to fold
  (two levels, saved across reloads). Finished, seen threads fold into one row like *12 finished*. Press it or
  use its chevron or arrow keys. Running, waiting, failed or unread threads each keep a row.
- Hover half a second in Projects, Pinned or Now for the chat's model, runner, account and fullest window,
  folder, starter, activity and final memory summary. Folded projects show up to three marks (waiting chats
  first, then working), then "+N".
- A chat's right-click: Pin, Rename, Archive, Mark as unread, Detach from its lead (a thread's), Copy path, Copy
  session ID, Fork, Load into a new chat, Delete.
- Fold **Library** by its heading. It holds Agents, Skills, Memory, Plugins & Connectors, Artifacts and
  **Accounts & limits**. Bars show each coding account's fullest window (amber from 80%, red when spent).
  The count (*3/4* enabled accounts ready) turns amber when all ready accounts near their limits, red at zero.
- **Ctrl+K** finds chats and actions (`pin` to pin or unpin) or changes settings (`ask`, `max`, `sonnet`, `mem off`,
  `1m`). Double-quote phrases in one title or message here or in `filament chats search <words>`.
  **Ctrl+F** finds in chat, **Ctrl+O** opens a folder, **Ctrl+B** toggles the sidebar. Drag left to hide it.

## Starting a chat: the Start
- **No Project** comes first and is the default, including `filament chat`. Use `--folder <path>` to choose a folder.
  Project starts and scoped IDEs keep their project. Filament's `Everything` folder must fit `agentLoop.roots` too.
- Start holds changes for this chat (blue dot, **↺**) until Send.
  - **Works in** offers *This folder*, *Another worktree* or *A new worktree*. Send creates `filament-<name>`
    beside the folder from the last commit. Your edits stay put. `worktree.copy` can copy ignored files.
  - **Repositories…** saves folders. Pick local bases and check destinations.
    **Changes** › **Repository worktrees…** offers recovery. Archive children first. Restore brings parents back too.
    `filament repositories status` lists copies. **Discard** needs permission and removes unused branches.
  - **Starts from** uses your defaults.
- The cards: **Memory**, **Tools** (the mode, each tool, connectors), **Sub-agents**, **Skills**, **Compaction**,
  **Instructions** (**Also tell it…** writes `instructions.session`).
- The engine: Filament's own loop on an API model, or a coding agent (Claude Code, Codex, Cursor, Antigravity, Qoder,
  Grok Build; Qoder and Grok Build are off until **Connect** in Settings › Coding agents), which builds its own
  context. The mode, memory, skills, MCP servers and Filament's tools reach both.
- The model and effort chips sit in the composer (effort `low` … `max`, or the model's default; **Auto**). A new
  chat's effort follows your defaults' `model.effort` until one is picked.
  On Codex, the tuning chip also offers **Speed**. The choice applies from the next turn until changed.
  **Inherit** lets Codex choose. **Standard** overrides Fast. **Fast** requests priority and can use more credits.

## Permission modes and asks

- In every mode, commands that only read run unasked (`ls`, `grep`, `git status/log/diff`, `uname -sm`, `sw_vers`,
  `whoami`…; never `hostname <name>` or `date <time>`, which set them); a `$` variable makes a
  command ask; writes inside `.git` ask even in Edit automatically; `privacy.bashDeny` patterns are refused always.
- Edit automatically edits in its folder and runs read-only commands; it asks before other commands and before writing
  outside its folder. Ask before changes asks before every edit and command. Full access allows everything, Filament's
  own asks too (`.git` writes, deletes through a link, buttons that send, an agent's allow-always, then taken); only
  your ask or review rules and **Second look** (`loop.secondLook`, once on) still ask.
- The ask card: **Allow**, **Always allow in this project**, **Deny** (with a reason the model reads).
- A coding agent's question comes one at a time (**Back**, **Skip**), its choices on the number keys or the arrows; a
  choice with a preview (Claude Code's or Grok Build's mockup or code) shows it under them, as written, while focused or
  picked, and Grok Build is told the preview picked.
- Settings › Permissions › **New chats start in** writes your defaults' `loop.permissions`, over the config's
  `agentLoop.permissions`. While the desktop app runs, Full access from a shell is refused: it needs the person's press.
- While an orchestrator that only reads leads the chat (Bug Hunter), it reads only whatever the chat's mode; its
  mode chip says Read-only.
- Picking a mode while a question waits answers it: the action is judged again under the new mode. **Allow** given
  after the chat went Read-only is refused.
- The shield chip's menu lists **Remembered rules**: commands always allowed in this chat, then the project's, each in
  words with **Forget**. There is no rule form: rules are made where the agent asks.
- The rest of Settings › Permissions (each for all chats or a project): **Cards wait for your answer**
  (`loop.cardWait`: 10 minutes by default, six hours at most, or *Until I answer*; past it Filament says no once, in
  every mode, the agent goes on with the rest and says what it would have run, and the card reads *Not answered in 10
  min*; a question the agent asks waits for the person), **Learn from approvals**
  (`loop.learnedPermissions.enabled`; off, it asks every time), **Offered in Memory after**
  (`loop.learnedPermissions.afterApprovals`), **Folders it may also read** (`loop.addedFolders`, read without asking),
  **Second look before risky commands** (`loop.secondLook`: deploys, migrations, force pushes, DROP… ask in every mode,
  with the Reviewer's five lines on the card), **Commands it never runs** (`privacy.bashDeny`), **Text hidden from the
  model** (`privacy.redact`), **Check after each edit** (`loop.verify.afterEdits`). Skill **filament-settings**.

## While a turn runs

- **Enter** steers at the next step. **Ctrl+Enter** vetoes. **Stop** offers **Force stop** after a few seconds.
  Esc never stops a turn. Settings › General › **Send with** and **A message while the agent works** change
  these defaults. *Wait for the turn's end* queues messages.
- Beside Send, ⌄ offers **Interrupt and send**, **Stop and compact** (Compact alone waits for the turn's end)
  and **Weigh aside first** (`/steer-fork`, or `loop.steerFork` for every message). A fork sorts corrections,
  questions and extra work. Extra work becomes proposed Plan tasks. This works in Filament's loop and with
  Claude Code session forks and Codex thread forks where Filament's hooks can reach the agent.
- Unread messages keep **Edit** and **Delete**. Pictures can join a running turn. Other files and messages
  that must wait enter the **queue** above the box. Each chat sends in order even when you're elsewhere.
  After a stop, failure or question, the queue explains the pause. **Continue** sends the next message.
- Claude Code and Grok Build / Cursor take steering at the next step, Codex during the turn. Antigravity
  takes over the turn. Qoder and other ACP agents without live steering get your words as yours after the
  next Filament tool result. Until that call you can edit or delete them. If the turn ends first, they go
  next. Pictures on that path wait for the turn's end. The bubble shows delivery.
- A command card has **Run in background**; the capsule's **Commands** lists each with **Stop**.
- **Automatic** follows a saved account order. Check the turn before retrying. See **filament-proxy**.
- **Model or effort** changes default to **At its next step**. With **Ask before a handoff**, an unanswered
  card means **From its next turn**. The loop, Codex, Claude Code and Grok Build / Cursor can continue in place.
  Changing engine or account starts a new turn with the selected history. On Anthropic's API, loop effort
  changes keep the cache on Opus 5.5, Sonnet 5.5 and Fable 5.2 (`rules.effort.inPlaceModels`).
  Use `filament set model.name <model> --chat <id> --now`. See **filament-coding-agents**.
- Pending messages and pictures follow the approved switch in order. The bubble names the model. **Edit** or
  **Delete** until handoff. Weighing stops. If the turn ends first, held messages start the next turn there.
  Stop cancels. Use **Copy to draft** for unsent messages. Check the reply before retrying an unconfirmed send.
- A turn runs until the model ends it, the person stops it, or a call fails: no round cap, no clock. **Retry** under a
  failed turn of Filament's own loop goes on from its last finished round, nothing sent or run twice; a coding agent's,
  or one the model declined (a refusal, failed with its reason), is sent again as its message.
- The rail at the frame's left edge (a chat of two turns or more): one dot per message of the person's, a preview on
  hover, a press scrolls there; twenty dots show at most, then it scrolls.

## Copyable drafts

For a paste-ready email, ticket reply or prompt, use a `draft` fence. Put only the text to copy inside,
including any subject and blank lines. Keep explanations outside. **Copy draft** copies one block.
**Wrap lines** starts on and changes only the display. Use more backticks on both outer fences than any
run inside the draft.

## Archiving

- Right-click a chat › **Archive**; Settings › General › **Auto-archive old chats** (after 3, 7, 14 or 30 days; only
  finished, unpinned chats with nothing unread); a project's menu › **Archive project**.
- An archived chat takes no turn Filament starts by itself: a command's end, a report, a letter, a come-back, a
  check-in and a goal's next round wait for its next turn. An archived project runs no routine or watcher.
- **Unarchive**: Settings › **Archived chats**, or the chat's right-click once the left bar's filter has *Show
  archived* on. Writing in an archived chat brings it back too.
- For a chat with threads, **Archive all** includes its threads. **Only this chat** leaves them under
  the nearest active chat above it. For worktrees and restoration see **filament-threads**.
- From a terminal: `filament chats archive <id>` is Only this chat and says how many threads stay, `--threads` Archive
  all; `filament chats unarchive <id>` names the threads back and each folder git did not make again
  (`foldersNotMade` in `--json`), `filament chats detach <id>` detaches a thread.
  `filament threads <chat>` lists a chat's threads and its lead; threads whole: skill **filament-threads**.

## The composer and its commands

- Tags in the box: `@file` (fuzzy), `@file#L10-40`, `@#symbol` (through a language server), a past chat by `@`/`#`
  (`[title](chat:<id>)`), `$skill`.
- `/status` (where the model goes, spend, health, agent, mode, effort, context and Codex speed requests where known),
  `/cost`, `/help`.
- `/goal <text>` proposes a slice. Check **Full goal instructions** (`/goal status`). `/goal accept` authorizes
  only that slice under the original restrictions. `/goal slice <text>` drops the old first step.
  Rounds pause on `[goal: done]`, `[goal: blocked: …]`, Stop, your message, `/goal hold`, 20 rounds or 2 hours.
  `/goal go` resumes. `/goal done` or `/goal abandon` closes.
- `/subagent <task>` (`model=`, `may=`, `start=ask|job|review|catchup`, `as=<tag>`…), `/subagent list|stop|apply <id>`;
  `/btw <question>` asks a read-only fork of this chat on the same model and effort. Its answer stays in Agents.
  If the fork is unavailable the draft comes back. The CLI uses `filament chat --chat <id> "/btw <question>"`.
- `filament chats tools <id> [turn] --json` lists saved tool outcomes without inputs or output.
  Defaults to the latest turn. Check `busy` before relying on the list.
- Check `filament chats recovery <id> --json` after a limit. Wait if busy. When `agent` is set, review
  `filament agents order <agent>`. Check actual work even without a receipt. On request, send only what
  remains with `filament chat --chat <id> "<remaining task>"`.
- `/set <path> <value>`, `/unset <path>`, `/settings [all|prefix]`: this chat's own layer.
- `/set model.meta <tag>`, `/unset model.meta` (skills **filament-orchestrators**, **filament-agents**); `/graph`,
  `/plan [words]`, `/workflow <words>`.
- `/steer-fork <message>`: **Weigh aside first**, above.
- `/craft <words>` opens the skill crafter; `/rewind`; `/welcome` (the tour).
- Room: `/compact [what to keep]` (and `/clear` in a coding agent's chat), `/autofit [30-95|status]`, `/compaction`.
- A coding agent's chat: `/sessions`, `/resume <id or words>`, `/new`, `/commands` (the agent's own, which pass
  through), `/autocompact`.
- Model-name suffixes: `-low` … `-max`, `-fast`, `@plan` / `@ask` (a coding agent's own mode), `#<session id>`.
  Any other `/…` goes to the model as text.

## Where a chat works

- **Move to project…** or drag. Files stay put. Approvals reset. Earlier turns teach their original project.
  **Undo move…** before a new turn, then **Move back to…**. For `filament chats move` use **filament-setup**.
  Exit 4 with `review`? Send that link unchanged for desktop approval. Verify with `chats show <id>`.
- Hover *folder* for its path. **Open in** offers editors, file manager and Copy path.
- The branch chip offers **Open Changes** and **Move to a worktree…**.
- **Changes** groups edits by repo and writer, including other chats' worktrees and builders' copies.
  **Outputs** lists files agents wrote outside Git.
- With coordinated repositories, **Apply** covers the builder's changes across them. **Files** › **Show changed
  files only** lists relative paths and missing checkouts. File rewind needs complete snapshots. For inherited
  turns or missing snapshots, rewind the conversation alone. **Undo** checks for later edits.
- **Move to a worktree…** moves this chat's uncommitted agent edits out of the old folder. **Move back** works
  until a turn runs there.
- Space or project menu › **Folders and worktrees…** shows **Remove worktree…** when safe, plus Filament's footprint
  and **Clean up…**.
- Each chat keeps its panes. Open **Changes** and **Terminal** in the header. **⋯** has Outputs, Files, Run
  (*Rounds*, *Calls*, *For developers*), Next request, **Hide panes** and **Layout** (**Grid as they open**,
  **One column**, **Tabs in one pane**, **Beside**, **Over the chat**, **Auto**). **Open beside** opens an agent's
  thread. A tile's **⋯** lets you move, close, **Pop out** or, on desktop, open **In a window of its own**.
- **Threads** appears in the header when present, orange for attention. Cards group by Needs you, Working and Done,
  with model, runner, branch, merge state, agents, **Allow once** / **Deny** or last letter, and **Open**.
  **Archive** requires finished work with nothing to merge and asks first for nested threads. The chip after the
  tabs opens parent or child chats, including *Archived*, and offers **Show in the Threads pane**.
- Ctrl+Alt+B toggles panes, Ctrl+Shift+D Changes, Ctrl+J Terminal, Ctrl+Alt+F floats or docks, F6 moves focus,
  Alt+W closes a pane. In Terminal, Alt+PageUp/PageDown cycle tabs (also in Ctrl+K, rebind in Settings).

## Context and compaction

- **Cache** shows the session's cached share of reported prompt tokens to one decimal. Open it for the latest request.
- Open the ring for this chat or Settings › Context for defaults. **Change…** sets a model's window globally.
  Under **How earlier turns are kept**, `context.compaction` sets **Your line** (`thresholdPercent`, 85%),
  **Then** (`mode`), **The way** (`method`) and **Summaries written by** (`writer`, `model`).
  `context.results` controls tool outputs.
- Filament checks its own loop before each round using the latest matching provider count, including cache
  reads and writes. **≈** marks estimates. It aims for half the line, summarizing older rounds and making room
  in completed turns together when needed. After 90 seconds of silence a cache fork gives way to the transcript
  writer. A provider refusal stops that summary without another call. The run records the reason and any
  charge. If needed the loop clears older results, keeps the newest round and checks again. The transcript
  and `filament chat` on stderr say what changed or why the request still reached the line.
- Settings › Experimental defaults to Recommended. Enable **Ask before compacting** for the choice of same
  model, side model, instant fold or agent compaction, then **Compact and send** or **Not now**.
- **Back after a break** (`context.compaction.resumeQuestion`) asks before a cold cache reads the chat again at
  full price. *Send as it is* skips compaction.
- **After an update** (`context.compaction.changeQuestion`) asks *Update the session before this message?*
  when instructions or tools change or a switch reopens a coding agent. **Just send from now on** stops it.
  An interrupted turn resuming after restart uses Instant fold if possible, otherwise Send as it is.
- Filament reuses agent summaries and never commissions background copies. Handoffs and recovery try a
  fitting local fold when allowed, then at most one automatic summary pass, possibly in slices.
- **Compact now…** or `/compaction` opens the card. **Show summary** opens the result. **Undo** until next send.
- Sub-agents compact at 85%. A handoff card lists what fits. **Summary by** can use the last model or a
  side model (`context.compaction.model`, else memory's) on Filament's copy even after an account limit.
- In two windows the first writes. Type, send or press a control to take over. View-only devices can't act.

## Common questions

- **"It keeps asking me"**: the chat's mode (the chip), **Always allow in this project**, or New chats start in.
- **"My message didn't send"**: it is past the line; answer the card.
- **"Where are the edits?"**: Changes, or Outputs for files outside git. Filament never commits.
- **"I want this off main"**: **Move to a worktree…**, or Works in › A new worktree at the start.
- **"Go back"**: `/rewind`, or Esc twice in an empty box.
- **"Stop it now"**: **Stop**, then **Force stop** if it holds; Esc stops nothing.
- **"My message is stuck over the box"**: the queue paused (a stop, a failure, a question): **Continue**.
- **"Where did my old chat go?"**: archived (Settings › Archived chats, **Unarchive**).
