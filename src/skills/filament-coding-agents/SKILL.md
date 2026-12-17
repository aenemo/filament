---
name: filament-coding-agents
description: Load it when the person asks to install, connect, sign in or update a coding agent, about an agent's accounts or plan, or why an agent's turn failed. It covers the coding agents Filament drives (Claude Code, Codex, Grok Build / Cursor, Cursor's SDK, Qoder, Antigravity): installing and connecting each, signing in and its accounts, every plan at once (Library › Accounts & limits), Settings › Coding agents step by step, updates, model names and effort, a model or effort switched while its turn runs, Filament's tools in each, why an agent's turn failed, and an agent's own `acp` settings.
---

# Coding agents in Filament

Use the `filament` command from your Environment or connection instructions.

## Always

1. Only on request, `filament agents sign-in <id>` opens a browser or gives a command.
2. Use hidden terminal input, `--key-stdin` or a saved provider (`--from <provider id>`). Never put keys in arguments or chat.
3. Leave **Turned off** accounts off. They keep their sign-in.
4. Run `filament agents` first for status, accounts, running and tested versions, and updates.

## The agents

| Agent | Install | Its own sign-in | Model names |
| --- | --- | --- | --- |
| Claude Code | `npm i -g @agentclientprotocol/claude-agent-acp` (needs Claude Code) | `claude auth login` | `claude-code/<model>` (`sonnet`, `opus`, `opus[1m]`, `haiku`) |
| Codex | `npm i -g @openai/codex` | `codex login` | `codex/<model>[-<effort>]` |
| Grok Build / Cursor | `irm https://x.ai/cli/unified/install.ps1 \| iex` (PowerShell), or `curl -fsSL https://x.ai/cli/unified/install.sh \| bash` | `grok login` (your Cursor or Grok account), or an `XAI_API_KEY` | `grok-build/<model>` |
| Qoder CLI | `npm i -g @qoder-ai/qodercli` | `qodercli login` | `qoder/<model>`; Qoder CN `qoder-cn/<model>` |
| Antigravity | **Install** on its card (Filament downloads it), or `filament agents install antigravity-acp` | the card's sign-in | `antigravity/<model>` |

- Claude Code, Codex and Grok Build / Cursor are on where their command line is found; Qoder and Qoder CN are added
  off until **Connect**. `filament agents detect`, or **Detect installed agents** on the console's Upstreams page,
  looks again. GLM Agent and GitHub Copilot CLI come from **Add a coding agent**'s registry search alone. Gemini CLI
  is retired in favour of Antigravity.
- Cursor is Grok Build / Cursor: Grok Build 2.0 (its unified build) signs in with your Cursor account and offers your
  plan's models (Grok, Composer), so Cursor's CLI is retired. A Cursor connection moved there once, at the update's
  first start, with its models by their Grok Build names (`cursor/cursor-grok-4.6-medium` is
  `grok-build/grok-4.6-medium`), your defaults, fallbacks, chats, projects and agent cards; a `cursor/…` name still
  sent runs there. A Grok Build 1.x signs in with no Cursor account: its **Update** runs the unified installer.
- Grok Build / Cursor runs as `grok agent --no-leader stdio`; every call it makes comes to the chat's switch, and a
  `use_tool` that reads its call from a file is refused (nothing can judge what it would run). Modes: `@agent`,
  `@plan`, `@ask`. The plan it proposes is a card: **Yes, build it**, **No, keep planning** (your words go with it on
  2.0) or **No, drop the plan**.
- Context: Claude Code and Codex report how full it is after every step; Grok Build / Cursor reports exact tokens per
  model at each turn's end and each model's window, and the meter counts its fill.
- **Library › Accounts & limits** shows Grok Build / Cursor 2.0+ weekly or monthly usage and reset,
  pay-as-you-go spend and plan. When due after a turn or at **Check now**, `grok usage --json` uses
  that account’s `GROK_HOME` and starts and stops Grok’s service. The card explains missing meters
  for signed-out, team-managed, xAI key, custom endpoint or 1.x accounts.
- A subscription (Claude Pro/Max, ChatGPT Plus/Pro/Team) works only through its own agent: sign the agent in and use
  `claude-code/…` or `codex/…`. A pay-per-token API key goes on a provider instead (skill **filament-proxy**).
- Effort: Claude Code's effort option, Codex's `-<effort>` suffix (`codex/<model>-high`), Grok Build's session option
  where its models offer one (1.x on an xAI account); on a Cursor plan each model runs at its one effort, without fast,
  and one asked for is said as not applied. A million-token window: the `[1m]` variant (`claude-code/opus[1m]`).
- Each chat is one agent session, kept across restarts; `/sessions` and `/resume <id or words>` find one again.
- What Filament says while an agent's turn runs (a sub-agent's report, a file someone changed) goes with its hooks
  where its session runs Filament's (Claude Code, Codex, Antigravity), read as Filament's, not the person's. The
  session holds those words from then on: neither the prompt that wakes it within the turn (a report it waited for)
  nor the next message hands its turn back to it as turns it missed.

## From the command line

| Ask | Command | Changes nothing? |
| --- | --- | --- |
| Signed-in accounts, versions, updates and mid-turn model or effort changes | `filament agents [list]` (`--json`) | yes |
| Plans, resets, availability, account orders and payment approval | `filament agents limits` (`--json`) | yes |
| Revoke automatic paid use for all chats on a connection | `filament agents revoke-paid <connection>` (`--json`) | no |
| Preview an order without sending a message | `filament agents preview <id> chat <chat>` or `agents preview <id> model <model>` (`--json`) | yes |
| Look again for the ones installed | `filament agents detect` | no |
| Install one, in Filament's terminal | `filament agents install <id>` (`claude-code`, `codex`, `cursor`, `antigravity-acp`…) | no |
| Let Filament run it, or stop that | `filament agents connect <id>`, `agents off <id>` | no |
| Sign it in, read it again, sign it out | `filament agents sign-in <id> [--account <name>] [--way <id>] [--from <provider id>] [--no-open]`, `agents check <id>`, `agents sign-out <id>` | no |
| An account added beside its Default, renamed, turned off or on, removed | `filament agents account add <id> <name>`, `agents account rename\|on\|off\|remove <id> --account <name>` | no |
| Every agent checked, one real word each (costs a little) | `filament doctor --turn`, or `--agent <id>` for one | yes |

Local read-only forms are `filament agents`, `agents list`, `agents limits` and both `agents preview` forms.
Only `--json` and `--help` flags apply. `--account <name>` picks one of an agent's accounts for `sign-in`, `check` and
`sign-out`; `check` alone reads each that is on. `account remove` asks (`--yes` asks nothing); the Default keeps its
name and stays: `agents off <id>` turns it off.

## Settings › Coding agents, step by step

1. **Add a coding agent** lists the ones Filament knows, then ACP's registry's by name (a search field): each with
   **Connect**, **Install…**, or the page to get its installer.
2. A connected agent's card: what it does in a chat (a chip per capability), its models (**Refresh**; each with
   **Agents at once**), and its accounts. An account's row: who it runs as, a meter per plan window and when it was
   heard, **Sign in**, **Sign out**, **Use a reset credit** where its plan is spent and it holds one, **Check now**, and
   in its menu **Sign in again**, **Rename**, **Remove**, **Turn off** (the Default keeps its name and stays).
3. **Add account** names one and signs it in at once. A sign-in by key offers **Use <provider>'s key** where Filament
   keeps one for that provider, sent without being shown (`--from <provider id>` at a terminal).
4. The card's menu says its version and the one this Filament was tested with, updates it, turns the agent off
   (accounts kept; **Turn on** brings it back), links its docs, and removes one Filament installed.
5. **Keep coding agents up to date** (`codingAgents.autoUpdate`, on): Filament puts the versions of Claude Code's
   adapter, Codex and Antigravity this Filament release was tested with (for npm's, the whole tested tree) in its own
   folder at once, checks each offline, and moves the agent once nobody has used it for an hour, never back to an
   older version; newer releases only with **Also take newer releases** (`codingAgents.newest`) on, two days after
   they come. Filament's own update
   hands the next release's list to the Filament that runs as it downloads: those install beside it, wait for that
   release apart from what the one that runs moves to (the card says so), and that release takes them as its own,
   installed and checked already. At a release's first start each agent moves to its tested program (installed and
   checked then where it wasn't) before its chats go on: a turn on it waits, its chat and card saying so, and **Send
   without it** goes on with the program that runs. The card says how it
   goes, with **Put back**, and a version that fails to start twice goes back by itself. **Update** takes the newest
   at once, switch or not; `FILAMENT_AGENT_UPDATES=0` keeps the looks off. A first **Install** takes the tested
   version too, switch or not: npm's for the whole computer at it, Antigravity's tested download.

- **Antigravity** (`antigravity/<model>`): **Install** on its card (Google's agy CLI, checked by SHA-512);
  **Update** then **Refresh** for a new model. Sign in with Google, Gemini Enterprise, a Gemini API
  key or Agent Platform; an added account signs in in a terminal (`agy acp --login`). Its plan quota shows per model
  group (Claude and GPT share weekly and 5-hour windows, Gemini has its own; either spent stops its group), from agy's
  own `agy usage --json` (1.5.22 or later: an older agy's card says **Update** brings it), run unchanged from a copy
  of Filament's own (`<data folder>/agents/usage`, or beside an installed agy) so agy's updater never replaces the
  program (an agy that can't start from a copy runs where it is, and its updater may replace it there), and read
  again with **Check now**. agy reports
  only this computer's main Google sign-in, so the Default account alone shows it; an added account says it gets none.
  Filament never reads agy's sign-in. A turn failing on its group's spent quota holds that group's models (tried last)
  until the group has room; agy's notice of it said as the turn's one reply (*Individual quota reached. … Resets in
  86h36m34s.*, no call made) fails the turn as its error does, so a sub-agent on agy goes on to its list's next model.
  While a group is held, a sub-agent's list, a relaunch's offer, a summary's writer and a chat's wake pass over its
  models as over any model that cannot run. Once every group is spent the account reads spent, as a spent plan does,
  and agy is held whole until the first one has room again. Modes: Default,
  Accept edits, Plan, Auto where the account offers it. A copy that changed under Filament (agy run by hand updates
  itself) is said on its card, with **Update** or **Put back**. Each Antigravity chat and sub-agent runs in an agy
  process of its own (one process runs every session's hooks and shows each the others' folders); a chat that resumes
  a session another chat holds (`/resume`, `#id`) goes on in that chat's process. A call of agy's own sub-agent (its
  `invoke_subagent`), at any depth, is judged by the chat whose turn launched the first, with one card where it asks.
- **Cursor through its SDK** (`cursor-sdk/<model>`): Settings › Experimental › **Cursor through its SDK**
  (`experimental.cursorSdk`), `npm install -g @cursor/sdk` (or the card's Install), the console's Settings › Templates
  › **Cursor through the official SDK**, a Cursor API key, **Test**. Grok Build / Cursor (`grok-build/…`) needs none
  of this.

## Accounts and plans

Claude Code uses your cache settings first. Filament asks for 1h in chats and 5m for workers and jobs
where supported. Warm sessions keep their lifetime.

- Add an account in Settings › Coding agents or with `filament agents account add`. Select it with
  `--account <name>`. A chat's account switch follows its model switch rules (see **filament-chats**).
- **Library › Accounts & limits** shows usage, pace, resets and spending chats. It refreshes after ten
  minutes on open or via **Check all** or ↻. The sidebar shows availability (*3/4*), red at zero.
- **Set order** or `filament agents order <id>`, then choose **Automatic** in a chat. Manual picks clear it.
  Only the person can approve charges. For order edits and limits load **filament-proxy**.
  After work hits a limit, check `filament chats recovery <id> --json`. Wait while busy, verify the
  result of any continuation, then ask only for work still outstanding. Never replay the original request.

## Codex speed

The tuning chip's **Speed** applies from next turn. **Inherit** lets Codex choose, **Standard** overrides
Fast, **Fast** requests priority and may use more credits. `/status` shows requests, never confirms service.
Refresh models in **Settings › Coding agents** if unavailable.

## Codex worker history

- In `filament agents`, **Blocked** is the default for personal history. **Shared** allows workers in Recents.
- **Set up private workers…** or `filament agents account workers codex private --account Default`.
  Sign in once more with the same account as directed. New workers use the linked **Separate** profile.
  For a manual **Add account**, in the chat's **Agents** tab, pick a model from the new account under **Agents run on**.
  Never copy sign-ins or replay a failed resume.
- Only on explicit request, confirm **Share worker history…** or run `filament agents account workers codex share --account Default`.
  **Block shared worker history** or `filament agents account workers codex block --account Default` stops sharing.
  Use the real label. This applies across chats. History stays intact.
- `filament chats workers <id> --json` lists decisions. For a waiting worker, append `<choice> --model <name>`
  using `filament models`. Check the exact account, history, edits and cost. Only on request, repeat with
  `--confirm <target.version>` or cancel with `filament chats workers <id> <choice> --cancel`.
  Exit 4 means send the person the `review` link. Check the list again. Never enable sharing to get past a block.

## A switch while its turn runs

The default is **At its next step**, once the agent's calls and hooks finish. With Settings › Experimental ›
**Ask before a handoff** enabled, choose that or **From its next turn**. An unanswered card waits for next turn.

- **Codex** interrupts and continues in the same thread on the selected model and level. Completed work stays.
  Mode and tier changes wait for next turn.
- **Claude Code** (adapter 0.93.0+) and **Grok Build / Cursor** (2.0+) continue in the same session and mode.
  If setting the model or effort fails, Filament restores the prior selection. If that fails too, it explains
  and stops. The next turn uses the chat's settings. Claude Code window changes (`opus` to `opus[1m]`) wait
  for a new turn because the session keeps its compaction line. A separate process can decline at the step.
- **Antigravity, Grok Build 1.x, Qoder, Cursor's SDK, older Claude adapters and other ACP agents** change
  model or effort next turn. See the card for why and `filament agents` for MID-TURN (`inTurn` in `--json`).
- **Changing engine, account or `model.window`** ends the turn at the next safe step, outside plan proposals
  and once its own background agents finish. Filament starts the next turn with the selected history or the
  recommended form that fits at launch. Agents take `words`, `fold`, `fold+2` or `plain`. The loop takes
  `send` or `fold` (one line per tool call without a model call). Either can summarize first with `handoff`
  or `side`. The card can pick a side model for this move alone. Stop cancels. If the turn ends first,
  only a held message starts the next turn. A chosen summary that fails is not replaced by another: the
  next way that needs no model call goes, and the turn's notes say why.
- An agent session that owes the chat turns (taken in from elsewhere, or not yet told them) writes no
  summary of it: Filament's side model or fold takes its place.
- **Messages waiting in Filament** follow an approved step to the selected account. A message already handed
  to the agent stays there. Until handoff you can edit or delete a waiting message. If the switch fails, check
  the bubble and use **Copy to draft**. Check the reply before resending if delivery is unconfirmed.
- The footer, record, memory outcome and subsequent agents use the final model. Codex has no per-model usage.
- `filament set model.name <model> --chat <id> --now` applies only its own switch. If other settings also need
  approval, it saves the setting and leaves the card. For a move use `--carry <form>` and optionally
  `--side-model <model>` with `--carry side`. Omit `--now` for next turn regardless of the handoff setting.

## Filament's tools in each agent

Filament gives each agent its own tools (task graph, memory, the agent tool, threads, Space…) over MCP, so what
Filament adds reaches every agent, not its own loop alone. Where the chat has Filament's agent tool, the agent's own
sub-agents are off (Claude Code, Codex, Cursor's SDK, Qoder, Copilot CLI) or refused at the call (Grok Build /
Cursor); Antigravity is only asked in words. A tool an agent's own list does not show is reached through
Filament's `mcp` tool (skill **filament-tools**).

A background `run_command` can keep Antigravity busy after its answer. Filament ends the chat turn without
cancelling those commands. Completion appears as *Antigravity · a background task ended* in its own turn.
A message sent meanwhile takes over in the same session.

## Why an agent's turn failed

Check `filament chats changes <id> [turn] --json`. Treat `during` as uncertain. Review `via: "command"` before Undo.
For tool calls, use `filament chats tools <id> [turn] --json`. Read `status` alongside `isError`.
Codex can report exit 1 for an empty search (`no-match`) or a capped result (`limited`). Check failures
before retrying. For one file, prefer `rg -m 4 pattern file` to a PowerShell pipeline.

Its request's pill in the console's Traffic names the kind:

| Kind | What happened | What to do |
| --- | --- | --- |
| `auth` | Not signed in, or the account cannot be used now | `filament agents sign-in <id>`, or another account |
| `limit` | A rate limit, an overloaded provider, a plan's window spent | Wait, **Use a reset credit**, or another account or model |
| `refusal` | The request as sent was refused (a model it does not have) | Another model; read its words |
| `overflow` | The chat no longer fits its context, or the answer ran past its output limit | Send again (below), or Compact (`/compact`) |
| `timeout` | Its provider did not answer it in time | Send again |
| `transport` | Its process died, its pipe broke, or its provider failed | Send again; `filament doctor --agent <id>` |

- **Not signed in**: `filament agents sign-in <id>`; `filament agents check <id>` reads it again after a sign-in in
  another terminal. Codex "not logged in": `codex login`, or the sign-in above.
- **Its context filled up** or compaction left the session too large. Next turn, Filament opens a fresh
  session from its copy, which starts at the agent's newest compaction, summary handed over or not, making
  room first if needed. Check the turn record; `/new` starts fresh by hand.
- **After its own compaction** the ring reads ≈ (*about N*): Filament adds its prompt and tools to the
  agent's figure until its next request counts it.
- **It works in the home folder**: no project folder reached it; start the chat in a folder.
- **A new model is missing**: **Refresh** on its card; for Antigravity **Update** first.

## An agent's own settings (`acp.*`)

Each coding agent is an upstream whose `acp` block the console's Upstreams page edits; it matters most where another
app uses a coding agent as its model:
- `acp.permissions`: how its permission prompts are answered: `allow-all` (the default), `allow-once`, `read-only`,
  `reject`, or `ask` (its own choices, put to the person).
- `acp.clientBridge`: `prompts` (the default), `full`, `native` (Claude Code through Filament's toolset), `off`.
- `acp.cwdDefault`, `acp.cwdAllowlist`, `acp.cwdFromUserMessages`: where the agent works when the client names no folder.
- `acp.sessionIdleMinutes` (240): when an idle session is let go; `acp.housekeeping` and `acp.housekeepingModel`:
  title requests answered by Filament; `acp.thoughts`, `acp.toolActivity`: how its thinking and tool calls show.

Installing Filament, keys, models and the rest of the command line: skill **filament-setup**. Agents on another
machine, lent to this one: skill **filament-machines**.
