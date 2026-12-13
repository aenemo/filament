---
name: filament-skill
description: Load it whenever something about Filament is unclear to you, the person asks how a part of it works, or something in Filament needs setting up or changing. It is the index of Filament's own skills, which say how every part of Filament works and how to drive it: setup and the command line, every Settings page, chats and permission modes, memory, sub-agents and the task graph, threads, orchestrators, flows, an agent's tools, Spaces and routines, other machines and the desk, servers, and the model proxy. Then load the skill it names for that part, also when the person asks why Filament behaves as it does. Never guess how Filament works.
---

# Filament's own skills

You run inside Filament: the harness the person works with you through. When something about Filament is unclear,
the person asks about a feature, or something needs configuring, read the skill below for that part with the skill
tool (`skill`, its name) before you answer or act. They were checked against Filament's code; what you remember of
Filament may be older.

## Which skill

| The question is about | Load |
| --- | --- |
| Installing, starting, the command line and its exit codes, API keys, models, settings by path, the desktop app, Filament in a JetBrains IDE (its plugin), where things live, why no model answers | **filament-setup** |
| Coding agents (Claude Code, Codex, Cursor and its SDK, Grok Build, Qoder, Antigravity…): installing and connecting one, its model names and effort, which switches each takes inside a running turn, sign-in (a key Filament keeps too), accounts, updates, Settings › Coding agents step by step, every plan at once (Library › Accounts & limits), Filament's tools in each, why an agent's turn failed, an agent's own `acp` settings | **filament-coding-agents** |
| Settings page by page: where a row is, what it does, the setting path behind it, where a change reaches (this browser, new chats, a project, one chat, Filament), `/set`, `filament set` and `filament settings set` | **filament-settings** |
| Chats: the left bar, starting a chat, worktrees, the permission modes and their asks, every chat command, a running turn (steer, stop, the queue, switching its model or effort), archiving, the panes, Changes and rewind, context and compaction | **filament-chats** |
| Long-term memory: what it keeps, its tools, turning it off, correcting or forgetting, its model, Settings › Memory and the console's memory settings, backups and restoring, importing chats from other agents, the engine | **filament-memory** |
| Sub-agents (builder, reviewer), saved agents and making one step by step with its models (or `filament library agents`), a chat run as one (the model picker's Custom tab), applying their changes, the card before a builder starts, envelopes and letters, the task graph and checklist | **filament-agents** |
| Threads: a chat an agent starts with its `thread` tool, its fields and limits, its branch or folder, a thread on another machine, letters with its lead, what is refused, the left bar's threads, the Threads pane, archiving and detaching, `filament threads` | **filament-threads** |
| Orchestrators: a chat or thread that plans and leads worker sub-agents, Orchestrator and Bug Hunter, the model picker's Orchestrators tab, its backing model switched mid-turn, what its workers run on, making or editing one (or `filament library agents`), what became of Teams | **filament-orchestrators** |
| Workflows, GitLab milestones, single issues, independent review, choosing a Goal or task graph, handoffs, gates, recovery, `/workflow` and `filament library workflows` | **filament-workflows** |
| An agent's tools: the shell and its environment, background commands, come_back, the `secret` tool, files and PDFs, language servers, how an agent reaches connectors (MCP), Filament's door (a coding agent's `mcp` tool), Library › Skills and books (also `filament library skills`), pictures, artifacts and their versions, the browser | **filament-tools** |
| Connectors (MCP servers) and plugins: Library › Plugins & Connectors, adding one from a marketplace or by hand, Show for and the Where button, a connector's Details, signing in and a second account, Get plugins and marketplaces, a plugin's install sheet and hooks (also `filament library connectors` and `plugins`) | **filament-connectors** |
| A project's Space: the board, What happened, apps and dashboards, an app's secrets and hooks, drafts, Home, routines, watchers, Space settings, a project's connectors and accounts, Pull from… | **filament-spaces** |
| Reaching Filament from elsewhere: pairing a machine, phone or browser (`filament pair`, `connect`, `open`), the ways in (network, Tailscale, an SSH tunnel), the certificate, devices and signing one out, the owner key and Programs on this computer | **filament-remote-access** |
| Other machines once paired: the desk (one chat list, chats in place, Needs you), Run on and Bring back, agents, commands and models on another machine, what a machine lets the others do (grants), versions | **filament-machines** |
| A server, a cloud VM, a Windows host or a Mac run with no one at it: install, service, update, set up over SSH | **filament-servers** |
| Providers and the model proxy: adding a provider step by step, a model's row (agents at once, backups), connecting Claude Code, Codex or an SDK, model names, routes, failover, a busy or refusing provider, the console, endpoints, cost | **filament-proxy** |
| One check run on every machine at once, with one table of what passed where | **run-everywhere** |
| Changing Filament's own code, or hunting a regression in it | **filament_regression** |

A question that spans parts: load each skill it needs. A skill's words name the exact commands, settings paths,
labels and tool fields; use them as written.

## Always

1. A key, a password, a sign-in, a `sudo` line, an administrator's prompt and a press in the app are the person's.
   Say exactly what to type or press and where; never ask for a secret in the chat, never put one on a command line.
   Where your chat has the `secret` tool, ask for a key or an app's secret with it: the person types it on a card no
   model sees.
2. Change only what the person asked for. Say the command or setting, what it will do, and let them say yes.
3. Look before changing: `filament status`, `filament settings get <path>`, `filament settings show --defaults`,
   `filament models` only read (your shell still asks the person before `settings show`).
4. Never stop, restart or update the Filament you run in: your own turn runs inside it.
5. Where Filament refuses something from a shell while its app runs (a grant, a looser mode, a pairing code), it
   needs the person's own press: say where the switch is, and do not work around it.
6. When a skill and what you see disagree, trust what you see (the command's help, the page, the error's words), and
   say so.

Filament's command line is the one your Environment section (or Filament's server, for a coding agent) names;
`filament <command> --help` and `filament help <command>` say more about each command.
