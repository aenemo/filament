---
name: filament-settings
description: Load it when the person asks where a setting is, what a row in Settings does, how to change a default or one chat's setting, or why a setting did not take. It covers every page of Filament's Settings (the gear at the left bar's foot), row by row: what each row does, the setting path behind it, where a change reaches (this browser, every new chat, a project, a Space, one chat, Filament itself), and how to change it from a chat (`/set`) or the command line (`filament set` for a chat, a project or the defaults, `filament settings set` for Filament's own).
---

# Settings, page by page

## In seven lines

1. Settings is the gear at the left bar's foot. Its search (the field at the top) finds a row by its name, its words,
   a setting path or a value, and lights it.
2. **Basics** (General, Appearance, Keyboard shortcuts) are this browser's own, but for **New chats start on**, which is
   the data folder's.
3. **New chats** pages (Permissions, Instructions, Language servers, Context, Memory) hold what a chat takes where it
   chose nothing of its own. **Applies to** at the top picks the place: all chats, a Space, or one project.
4. A chat's own value: `/set <path> <value>` in that chat, `/unset <path>`, `/settings <path>` to see where a value
   comes from; from a shell, `filament set <path> <value>` with `--chat <id>`, `--project <folder>` or `--defaults`.
   A chat's sheets (its Overview, its context ring, the Start board) change the same values.
5. **Filament** pages hold Filament's own configuration; `filament settings set <path> <value>` sets the same fields
   (server, agentLoop, observability, alerts, memory, ui, telemetry, experimental, the request rules the console's
   Rules page sets (`rules.resilience.failover`, `rules.cache.ttl`…, never `rules.headers.set`), and
   `sessions.resumeAfterRestart`, `sessions.idleWakeMinutes`, `sessions.commitTrailer`, `codingAgents.autoUpdate`,
   `codingAgents.newest`);
   `filament settings get <path>` reads any.
6. A change that lets agents do more (a looser mode, a root folder, a way in) is refused from a shell while the
   desktop app runs: it is the person's press on the page. A key is never a word on a command line: typed as stars,
   or piped in (`filament keys set <id> key --key-stdin`).
7. What Filament keeps across chats is not in Settings but in the **Library** (the left bar's foot): Agents, Skills,
   Memory, Plugins & Connectors, Artifacts, and **Accounts & limits** (every coding agent's plan).

## Basics (this browser)

| Page › Row | What it does |
| --- | --- |
| General › **Welcome tour** | Opens Filament's first steps again |
| General › **New chats start on** | The model a new chat starts with: the last used, or one picked. Not this browser's: kept for the data folder (`ui.newChatModel`), so every device and `filament chat` start on it |
| General › **When a chat finishes**, **When a chat fails**, **When a chat needs your answer**, **Notification sound** | Notifications while the tab is out of sight; in the desktop app, its own **Notifications** switch (the tray's) |
| General › **Send with** | Enter, or Ctrl+Enter (⌘+Enter) |
| General › **A message while the agent works** | Steer it now (into the running turn) or wait for the turn's end (the queue) |
| General › **Auto-archive old chats** | Off, or after 3, 7, 14 or 30 days without an update |
| Appearance | **App theme**, **Animations**, **UI font size**, **Code font size**, **Show reasoning**, **Show todos**, **Group exploration tools**, **Group terminal commands**, **Group file changes**, **Chat status**, **Performance mode** |
| Keyboard shortcuts | Every shortcut, rebindable |
| Archived chats | Chats and projects archived, each with **Unarchive** |

Animations pause when a chat is hidden. On KDE X11 with `/usr/bin/xprop`, this includes a window on another desktop.
Work continues. Choose **Animations** in Appearance locally.

## Models and agents

- **Providers**: each provider with its name, key (sealed; **Replace**), plan, models (a tick keeps one in the picker,
  **Ping**, **Agents at once** 1 to 64, **Tune ›**, **Backups ›**), **Add a provider**. Its **Name** (first on its
  page, a step of Add) is what the model picker's tab calls it: two keys of one provider get names apart. A name
  another provider has is refused with a free one (`Anthropic 2`); two alike from before show their ids there,
  `Anthropic (work)`. Above them **Use backups when a provider fails** (`rules.resilience.failover`). From a shell:
  `filament keys add [--name <name>]`, `filament keys list`, `filament keys show <id>`, `filament keys set <id> <field>
  <value>` (a provider's name, switch, address, billing, hidden models, prefix…), `filament routes backups <model>
  <provider>=<model there>` (a model's **Backups ›**). Skill **filament-proxy**.
- **Coding agents**: Claude Code, Codex, Cursor, Grok Build, Qoder, Antigravity and ACP's registry's agents: connect
  or install, each account (**Turn off**, **Turn on**) with its plan's meters, models with Agents at once; every
  plan at once is Library › **Accounts & limits**. Under Your agents, **Keep coding agents up to date**
  (`codingAgents.autoUpdate`, on; `FILAMENT_AGENT_UPDATES=0` keeps it off, and the switch can't turn it back on):
  Filament moves Claude Code's adapter, Codex and Antigravity to the versions this release was tested with, never
  back to older ones (**Also take newer releases**, `codingAgents.newest`, off: newer releases too, two days after
  they come), each checked offline before any chat uses it; Filament's own update readies the next release's as it
  downloads. A card's **Update** does it at once; **Put back** returns the version it moved from. Skill
  **filament-coding-agents**.

## New chats (every chat that chose nothing; Applies to a project or a Space)

Under each row: where its value comes from, with **Reset** where this place holds its own. A project holds folders,
rules, commands, hidden text, the check, instruction files, skills, hooks and memory's two switches; the mode, the
told words, the web and context are each chat's.

| Row | Setting | |
| --- | --- | --- |
| Permissions › **New chats start in** | `loop.permissions` | Read-only (`read-only`), Edit automatically (`edit`), Ask before changes (`ask`), Full access (`auto`) |
| **Learn from approvals** | `loop.learnedPermissions.enabled` | Off: it asks every time |
| **Offered in Memory after** | `loop.learnedPermissions.afterApprovals` | Approvals before Memory offers a rule (5) |
| **Cards wait for your answer** | `loop.cardWait` | Minutes a permission card waits before Filament says no for you and the agent goes on: 5, 10 (the default), 30, 60, or Until I answer (`0`); six hours at most |
| **Folders it may also read** | `loop.addedFolders` | Read without asking; a project's add to yours |
| **What it may and may not do** | `loop.rules` | The rules in words, each with **Forget**; made where the agent asks |
| **Second look before risky commands** | `loop.secondLook` | Deploys, migrations, force pushes, DROP… ask in every mode, with the Reviewer's five lines |
| **Commands it never runs** | `privacy.bashDeny` | One pattern a line, `*` any run |
| **Text hidden from the model** | `privacy.redact` | One regular expression a line |
| **Check after each edit** | `loop.verify.afterEdits` | A command run after edits (`npm run lint`) |
| Instructions › **What every chat is also told** | `instructions.session` | Words added to every chat's instructions |
| **Your files, read in every chat** | `instructions.userFiles` | Your own CLAUDE.md-like files |
| **Read instruction files** | `instructions.load` | Off: none read, from a running chat's next compaction |
| **Project instruction files** | `instructions.files` | AGENTS.md, CLAUDE.md, `.filament/instructions.md`… in the chat's folder and each above; a folder: its Markdown files |
| **Your skills** | `skills.on` | Opens Library › Skills |
| **Hooks** | `hooks` | One a line, `post-tool(edit) npm run lint` |
| **Read web pages**, **Search the web**, **Drive a browser** | `plugins.web.fetch`, `plugins.web.search`, `plugins.browser` | |
| Language servers › **Which serves a file**, **Add a server of your own** | `lsp.servers` | A switch per server found |
| Context › **Your line** | `context.compaction.thresholdPercent` | Where room is made, % of the window. Moved, Claude Code's session is not reopened: Filament holds the line, mid-turn too, till the session takes it |
| **Then** | `context.compaction.mode` | Ask me, or Just do it |
| **Back after a break** | `context.compaction.resumeQuestion` | Ask when the cache is cold, or just send |
| **After an update** | `context.compaction.changeQuestion` | Ask after what the chat sends ahead changed |
| **The way** | `context.compaction.method` | One summary (`summary`) or Instant fold (`fold`) |
| **A coding agent's way** | `context.compaction.agent` | Suggested, its own compaction (`own`), it writes a summary (`self`), Filament's copy (`ours`) |
| **Summaries written by** | `context.compaction.writer` | The same model, or a side model (`context.compaction.model`) |
| **While your agent works** | `subagents.envelopes` | Other agents' results sealed or whole |
| **Advanced** | `context.carry`, `context.compaction.instantTokens`, `fork.transcript` | A fresh start's carry, the instant fold, what forks carry |
| Memory › **What memory holds**, **A project's memory** | | Lead to Library › Memory, and to a project's page |
| **Other agents** | | Memory's door for other agents, on Connect other apps |
| **Leave this project out of memory** | (memory's left-out folders) | Under a project: no capture, no recall there |
| **Memory reads its chats**, **Searchable** | `privacy.learn`, `privacy.index` | Under a project |
| **Model** | `memory.models.summarizer`, `memory.models.effort` | `filament memory models` lists choices. Auto skips agents. |
| **The engine** | | Install, Restart, Uninstall |
| **Recall by meaning** | `memory.engine.embeddings` | |
| Backups: **Back up daily**, **Backup folder**, **Hour of day**, **Backups kept** | `memory.backups.enabled`, `memory.backups.folder`, `memory.backups.hour`, `memory.backups.keep` | |
| **Memory folder** (Advanced) | `memory.folder` | |

Memory's off switch is Experimental's **Use memory** (`filament memory on|off`). Skill **filament-memory**.

A chat's tool switches (`loop.tools`, a map of tool names: **Ask for secrets** is `secret`, **Come back later**
`come_back`) have no Settings row: the Start board's Tools card before a chat starts, its Overview once it runs, or
`/set loop.tools` with the whole map.

## Filament (Filament's own configuration)

| Page › Row | Setting |
| --- | --- |
| Connect other apps › **Address**, **Address with /v1** | Copy, with the apps that take each |
| **Listens on**, **Port** | `server.host` (This computer only `127.0.0.1`, Every network address `0.0.0.0`), `server.port`; after a restart |
| **Newest key**, **New key** | The inbound keys, masked; a new key goes first and four before it keep working |
| **Ask apps for a key** | `server.requireAuth` |
| **Set up an app** | A block to copy for Claude Code, Codex or an SDK |
| **Other agents** | Memory's door for other agents (`/mcp/memory`) |
| Advanced | `server.allowedHosts`, `server.advertiseEffortSuffixes` |
| Remote access › **This machine**, **This device** | Its name; sign out |
| **Programs on this computer** | `server.loopbackTrust`: what a program on this computer needs to be let in |
| **Calls without the owner key** | How many calls came without it (a count, nothing to set) |
| **Reach this machine on my network**, **Port** | `server.lan.enabled`, `server.lan.port`; **Certificate**, **Certificate key**, **Windows Firewall** |
| **Share on my tailnet**, **Trust my own tailnet login** | `server.tailscale.serve`, `server.tailscale.trustOwnLogin` |
| **Machines** | A card for each machine with what each lets the other do: skill **filament-machines** |
| **Machine map** | On the local desktop, review connection directions and approve agent access per machine. See **filament-machines**. |
| **Thread views** | Approve, deny or end a device’s read-only view of a remote thread running here. See **filament-remote-access**. |
| **Add a machine**, **Browsers and command lines**, **New code** | Pairing and devices: skill **filament-remote-access** |
| **Set up a machine over SSH** | Skill **filament-servers** |
| **Machines** › a machine's **Left bar** | `ui.desk.hidden`: the machines whose chats this computer's left bar leaves out (all listed by default); `filament desk` |
| Agent loop › **Roots** | `agentLoop.roots`: the folders it may work in |
| **Reader model** | `agentLoop.readerModel`: who reads for `delegate_read` |
| Result cap, tree snapshots | `agentLoop.resultCapChars`, `agentLoop.treeSnapshots` |
| **Steps before it says where things stand** | `agentLoop.quietSteps`: replies in a row with no words to the person before Filament asks the agent where things stand (5; 0 never) |
| **Variables passed to commands** | `agentLoop.envPass`: the names; each row says where its value comes from, **Set value…** seals one (`PUT /api/env-pass/<name>`), **Forget value** drops it |
| **Where they edit** | `agentLoop.subagents.workspace`: Auto, Patch, Worktree, Session folder |
| **How soon they compact** | The way to where it is set: Library › Agents, under **Every sub-agent** |
| Library › Agents › **Sub-agents compact by** | `agentLoop.subagents.lineMost`: the most a sub-agent's context holds before it compacts, in thousands of tokens on the page (400K; 20K or more; **No ceiling**, 0: 85% of its model's window alone). A sub-agent takes it as it starts and keeps it: a change holds for those started after it |
| The web hands | `agentLoop.web.searchProvider`, `agentLoop.web.searchApiKey` (sealed), `agentLoop.web.searchEndpoint`, `agentLoop.web.allowPrivate` |
| **Go on after a restart** | `sessions.resumeAfterRestart` |
| **Check in on an idle agent after (minutes)** | `sessions.idleWakeMinutes` (0 off) |
| **Filament as co-author on commits** | `sessions.commitTrailer` |
| Space › **Model for Spaces**, **When an app asks an agent** | Every Space's default model and effort, and an app's ask; a Space's own in its ⋯ › **Space settings…** |
| **Pause all** | Every Space's routines and watchers |
| **Spaces with their own** | The Spaces that chose their own, each with a way to it and **Use these** |
| Data and privacy › **Your conversations in the log**, **Filament's own calls in the log** | `observability.storeBodies`, `observability.storeInternalBodies` |
| **Keep runs for**, **Room for pictures** | `observability.runEvents.retentionDays`, `observability.runEvents.imagesMaxMB` |
| **Data folder**, **Configuration file** | Where they are, with Copy |
| Alerts | `alerts.failover`, `alerts.degraded`, **A day's spend** `alerts.dailyCostUsd` (it only tells) |
| **Anonymous usage statistics**, **What's sent** | `telemetry.enabled`: on in official builds, off in builds made elsewhere until turned on (or `FILAMENT_TELEMETRY=1`); `DO_NOT_TRACK=1` or `FILAMENT_TELEMETRY=0` keep it off, and the switch can't turn it back on. No notice at start; the Windows installer asks on a first install |
| Usage stats | A range's calls, money, by account and by model; **Export CSV** |
| Import | Chats from other coding agents, only read |
| Feature board | Each feature's switch and its number |
| Experimental › **Name chats with memory's model** | `experimental.nameChats` |
| **Memory's model** | Which model that is, with a link to Settings › Memory |
| **Parallelize tasks** | `experimental.parallelizeTasks`; one chat's own is `subagents.parallelize` |
| **Weigh your messages aside** | `loop.steerFork` |
| **Use memory** | `filament memory on\|off` |
| **Ask before a handoff** | `experimental.askHandoff`: off, a switch of model, coding agent or account carries the chat over as its card's Recommended would, with no card |
| **Ask before compacting** | `experimental.askCompaction`: off, Filament makes room as the compaction card's Recommended would, with no card; the chat's own `context.compaction.mode`, `resumeQuestion` and `changeQuestion` still say whether there is a question at all |
| **Start fresh after a cold cache** | `experimental.freshAfterCold`: on by default, a coding agent's session whose cache went cold after a break, or one switched back to, starts fresh from Filament's copy — the instant fold, else the side model's summary, else the fold; a session that holds little, or turns Filament's copy only points to, goes on as it stands; off, it goes on in its old session |
| **Cursor through its SDK** | `experimental.cursorSdk` |
| About › **Version**, **Updates**, **Running for**, **Restart Filament**, **Open the console**, **Records** | |

The console (About › **Open the console**) holds the rest: Settings › Server (`server.maxBodyBytes`), Observability
(`observability.logFile`, `observability.ops.logFile`: a file's name inside the data folder; a whole path, or one
outside it, is refused), the Prompts page (`agentLoop.systemPrompt`), Rules, Routes and Upstreams.

## Change one for the person

1. Find the row above. Read first: `/settings <path>` in a chat, `filament settings get <path>` for Filament's own,
   or `filament settings show --defaults` (`--chat <id>`, `--project <folder>`) for what a chat takes there.
2. One chat: `/set <path> <value>` in it (or its sheet), or `filament set <path> <value> --chat <id>` from a shell
   (`filament chats` lists the ids; it takes at the chat's next turn, or with `--now` a model or effort reaches a turn
   running there at its next step, as the card over the box asks: skill **filament-chats**). Every chat that chose
   nothing: the New chats page under All chats, or `filament set <path> <value> --defaults`. A project: the page with
   **Applies to** on it, or `--project <folder>`, which takes only the repository's own settings (`privacy.learn`,
   `privacy.index`) and says so for the rest. `--unset` in place of the value goes back to the layers below.
3. Filament's own: the page, or `filament settings set <path> <value>`. Say what it will do first; one refused while the
   app runs is the person's press on that page.
4. The model new chats start on: `filament set model.name <model> --defaults` (`filament models` lists the names),
   kept for the data folder as General's row is.
5. A key, a password or a sign-in: never ask for it in the chat. Where your chat has the `secret` tool, ask with it
   (skill **filament-tools**); else say where the person types it (the provider's page, the console's Settings).
   An MCP server's or a language server's credentials (`plugins.mcp`, `lsp.servers`) show as a placeholder in
   `/settings`, a `/set`'s reply and its change card; a `/set` that sends the placeholder back keeps the stored value,
   and one typed into `/set` is masked in the transcript.

## Common questions

- **New chat model.** General › **New chats start on** or `filament set model.name <model> --defaults`.
  If unavailable, the app uses the last model and the CLI picks one. Use `model.name` to avoid ambiguity.
  While the desktop app runs, the person picks modes (`…@<mode>`) there.
- Set `model.fallbackOrder` and `model.accountRecovery` in the chat’s model picker. See **filament-proxy**.
- **Codex speed.** `filament set model.codexSpeed fast --chat <id>` requests priority from next turn.
  See **filament-coding-agents** for cost, choices and availability.
- **Reasoning.** `filament set model.effort high --defaults` or the tour's **How hard it thinks**.
  A chat's own choice takes priority.
- **"Make every new chat start in Edit automatically."** Permissions › **New chats start in**, All chats
  (`loop.permissions` `edit`); one chat: the shield chip by the model.
- **"Stop asking me about npm test."** **Always allow** on its ask; the rules list under **What it may and may not do**.
- **"Compact earlier."** Context › **Your line**, or that chat's context ring.
- **"Bring back the welcome tour's card."** The left bar's card stays until its **Don't show again**:
  `filament settings set ui.welcome.card true` brings it back. `/welcome` opens the tour itself.
- **"Bring back the Discord card."** / **"Where is Filament's Discord?"** The left bar's **Join the community** card
  opens the invite and goes with **Join Discord** or **Don't show again**; `filament settings set ui.community.card true`
  brings it back. The invite is the one in `src/community.json` on the public repository's main branch.
- **"Let sub-agents run longer before they compact."** Library › Agents › **Sub-agents compact by**, or
  `filament settings set agentLoop.subagents.lineMost 600000` (0: no ceiling). A chat's line never moves a sub-agent's;
  one already running keeps the line it started with.
- **"My setting did not take in this chat."** The chat chose its own: `/settings <path>` says where its value comes
  from; `/unset <path>` makes it follow the defaults again.
