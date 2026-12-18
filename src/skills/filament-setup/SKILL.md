---
name: filament-setup
description: Load it when the person asks how to connect a key, why no model answers, which command does something, how to change a setting, or to check their setup. It sets Filament up, or finds what is missing, with its own command line and Settings: status, models, API keys, the coding agents' commands (the rest of them in filament-coding-agents), memory's model, settings by path, the desktop app, where things live, exit codes and troubleshooting.
---

# Setting Filament up

`filament` means the command in your Environment or server connection instructions. Use `--help` for options.

The tour offers **Coding agents**, **API keys (optional)** and **Default model**. **Use an API key** opens
providers. Check `filament agents` and `filament models` first. A subscription alone may work.

## In seven lines

1. Look first: `filament status` says what runs, what answers, which keys and coding agents are set up, and memory.
2. A key is the person's to type. Never ask for one in the chat, never put one on a command line: they run
   `filament keys add <provider>` in a terminal of their own (it shows stars), or Settings › Providers › **Add a
   provider**. Where your chat has the `secret` tool (its **Ask for secrets** switch), ask with it: they type it on a
   card no model sees, for a provider Filament has (tested first), a coding agent's sign-in (never your own) or a
   Space app's secret (skill **filament-tools**).
3. A sign-in is the person's too: `filament agents sign-in <id>` opens their browser, or gives them a line to run.
4. Change nothing the person did not ask for. Say the command, what it will do, and let them say yes.
5. Read the exit code: 0 done, 1 failed, 2 typed wrong, 3 no Filament answers, 4 needs the person (a terminal, a
   browser), 5 busy (a turn runs), 6 another Filament of this data folder starts or runs, 130 stopped.
6. `filament stop`, `restart` and `update` end your own turn, which runs inside this Filament (each is refused with
   exit 5, or cuts your turn with `--force`), and a second Filament of this data folder is refused (exit 6). Give the
   person the command, unless they ask you to run it.
7. While the desktop app runs, a change that lets agents do more unasked (Full access, a rule, a root folder, keys)
   is refused from a shell (403): it needs the person's press in the app. Say where the switch is.

## What each command is for

| Ask | Command | Changes nothing? |
| --- | --- | --- |
| Where it stands | `filament status [--json]` | yes |
| The models a chat can run on | `filament models [--json]` | yes |
| The coding agents, each account and who it is signed in as | `filament agents [list]` | yes |
| The providers with a key (masked) | `filament keys [list]` | yes |
| Memory status and eligible models | `filament memory`, `filament memory models` | yes |
| Chats, threads and letters | `filament chats [--json]`, `chats archived`, `threads <chat>`, `threads letters <chat>` | yes |
| Saved file changes and uncertain edits | `filament chats changes <id> [turn] [--json]` | yes |
| Latest cache usage and refusals | `filament chats cache <id> [--json]` | yes |
| Other machines' chats in this computer's left bar | `filament desk [list]`, `desk hide\|show <machine>` (skill **filament-machines**) | `desk` and `desk list` only read |
| A chat's turn stopped; a chat archived or back, pinned or let go, renamed; a thread detached or started | `filament chats stop\|archive\|unarchive\|detach\|pin\|unpin <id>`, `chats rename <id> <title>`, `threads start <chat> --brief <words>` | no |
| One setting | `filament settings get <path>` | yes |
| What a chat, a project's chats or every new chat runs with, and where each value comes from | `filament settings show --chat <id>`, `--project <folder>` or `--defaults` (`--all`, or a setting after `show`) | yes |
| Everything checked: config, the running server, every agent | `filament doctor` (`--turn` runs one real word per agent and costs a little; `--agent <id>`) | yes, once the data folder exists (see below) |
| The data folder and config file | `filament where` | yes, once the data folder exists (see below) |
| A provider's key | `filament keys add [provider] [--plan <id>] [--prefix <name>] [--name <name>] [--no-test]` — the person runs it; `--name` is what the model picker calls it, needed apart for a second key of one provider | no |
| A server of one's own that speaks OpenAI's or Anthropic's API (a gateway, vLLM, a router) | `filament keys add openai-compatible --address <url>` or `anthropic-compatible`; a key only where piped in (`--key-stdin`) or typed | no |
| Is that key right | `filament keys test <id>` | no — it calls the provider |
| Remove a key | `filament keys remove <id> [--also]` (asks; `--also` takes its routes) | no |
| A provider's fields: address, key set or not, prefix, billing, the models it hides, the routes that name it | `filament keys show <id>` | yes |
| A provider's field changed (its name, switch, address, billing, hidden models, prefix…), a new key, its headers | `filament keys set <id> <field> <value>`, `keys set <id> key` (stars, or `--key-stdin`), `keys set <id> headers --json-stdin` (skill **filament-proxy**) | no |
| Where each model goes first, its backups, failover | `filament routes`, `routes show <model>` | yes |
| A model's backups set | `filament routes backups <model> <provider>=<model there> …` (`--none` for none) | no |
| Find, install, connect a coding agent | `filament agents detect`, `agents install <id>`, `agents connect <id>` | no |
| Sign an agent in, check, out | `filament agents sign-in <id> [--account <name>] [--way <id>] [--from <provider id>] [--no-open]`, `agents check <id>`, `agents sign-out <id>` | no |
| An agent off | `filament agents off <id>` | no |
| An agent's accounts: one added beside its Default, renamed, turned off or on, removed | `filament agents account add <id> <name>`, `account rename\|on\|off\|remove <id> --account <name>` | no |
| The model a Space's agents run on, its effort, what an app's ask does; a routine's model | `filament space settings [--project <folder>]`, `space set model\|effort\|asks <value> [--project <folder>]`, `space routines --project <folder>`, `space routine <id> model <name> --project <folder>` (skill **filament-spaces**) | `settings`, `routines` and `routine <id>` only read |
| Memory on or off, its model | `filament memory on`, `memory off`, `memory model <name, auto or off>` | no |
| A setting changed | `filament settings set <path> <value>` | no |
| The saved agents and orchestrators, one whole | `filament library agents`, `library agents show <tag>` | yes |
| A saved agent or an orchestrator made, changed, removed, or used by your agent | `filament library agents add\|edit\|remove\|use <tag>`, `--orchestrator` for one (skills **filament-agents**, **filament-orchestrators**) | no |
| The connectors, skills and plugins at a place, where one stands at every place, the saved workflows | `filament library connectors`, `library skills`, `library plugins`, `library workflows` (`--chat <id>`, `--project <folder>`); `library connectors\|skills\|plugins where <name>` | yes |
| A connector added, changed, switched, tested, removed or its place's list tidied; a skill added, written, switched or removed; a plugin switched; a saved workflow drafted into a chat | `filament library connectors add\|edit\|on\|off\|inherit\|test\|remove <name>`, `library connectors tidy`, `library skills add\|write\|on\|off\|inherit\|remove`, `library plugins on\|off\|inherit <id>`, `library workflows draft <key> --chat <id> <goal>` (skills **filament-connectors**, **filament-tools**, **filament-workflows**) | no |
| A chat's setting, a project's or every new chat's (effort, mode, the model new chats start on) | `filament set <setting> <value> --chat <id>`, `--project <folder>` or `--defaults`; `--unset` for the layers below | no |
| Open the harness in a browser, paired | `filament open [console] [--no-open]` | no |
| Find a chat, its folder and project, or a destination | `filament chats search <words>`, `chats show <id>`, `chats projects`, each with `--json` | yes |
| Review waiting workers | `filament chats workers <id> --json` | yes |
| Start or cancel one worker on request | `filament chats workers --help` and **filament-coding-agents** | no |
| Preview a move or undo | `filament chats move <id>` with `--project <id, name or folder>`, `--outside` (No Project) or `--undo` | yes |
| Apply the move or undo | Repeat with `--confirm <value>` from that preview | no |
| Send a chat a message | `filament chat [--chat <id>] [--model <name>] [--folder <path>] <message>` | no |
| Inspect and manage repository worktrees | `filament repositories --help` | no |
| The whole walk-through | `filament setup` — the person runs it, at a terminal | no |
| The inbound key other tools use | `filament print-key` (masked; whole only with `--reveal` at the person's terminal) | yes, once the data folder exists (see below) |

A plain `filament chat` starts in **No Project** on the chosen machine. For local chats, `--folder .` uses your terminal folder.
With `--machine`, give the full path there. The remote server resolves any relative path from its own working folder.

For moves, use `filament chats move <id> --project <project-id> --json` or replace the destination with `--undo`.
- Exit 4 with `review` means nothing moved. Include that Markdown link unchanged in your reply, outside code.
  It opens the desktop preview for the person to confirm. If unavailable, use the chat menu in the desktop app.
- For a returned preview, show the destination, permissions, settings and memories. Once approved, repeat the
  command with `--confirm` and the exact `version` (or `undo` for Undo). A new turn requires a fresh move back.
- Verify `projectId`, `cwd` and `outside` with `filament chats show <id> --json`. Files stay put. Approvals never
  transfer. Earlier turns teach Memory in their original project.
- Asking the moved chat to undo starts a turn. Undo expires when it finishes. On exit 5 wait for any move or turn
  in progress. Offer `reviewMoveBack` as a **new move** or preview `previousProject` from `chats show`. Get fresh
  approval. A warm cache or bound coding agent can block a move.

For a coordinated chat, keep the same `--folder <project>` and `--model <model>` throughout.
Without `--folder`, the worktree source defaults to the terminal folder locally or the newest chat’s folder remotely.
Use `filament repositories --json` to read suggestions and the revision. To replace the project list,
use `filament repositories save --revision <revision> --folders <JSON-array-of-absolute-paths>`.
Read the resulting member IDs and new revision. Removing a member leaves its files alone.

Run `filament repositories preview --repositories <id,id> --branch <name> --revision <revision>`.
Optional `--bases` takes a JSON object mapping member IDs to local branch names. Review the folders and
commits. Give `filament chat` the same selection, the available branch name and `--preview <digest>`
before the message. A changed base requires another preview. Use `filament repositories status` for
progress and versioned recovery actions. Where a press is required, use Start or the project's Space.

`where`, `doctor` and `print-key` read the data folder themselves, not the running Filament: where it has no
`config.json` they make one with a new inbound key, and `secret.key`. A `--data-dir` or `FILAMENT_DATA_DIR` that names
no folder yet is a new Filament's: run them there only when the person wants one.

Your shell runs only these without asking, and only with `--json` or `--help` as flags: `status`, `models`, `chats`,
`threads [list] <chat>`, `desk [list]`, `agents [list]`, `keys [list]`, `keys show <id>`, `routes [list]`,
`routes show <model>`, `memory [show]`, `settings get <path>`, `help`, `--version`. Every other command, and any
other flag (`--machine`, `--data-dir`), asks the person first. Nothing these print holds a key: a key
shows as `set`, its masked part only at the person's own terminal, and a header's value never.

Another machine's Filament: `--machine <name>` after `filament connect` (skill **filament-remote-access**). A server's
`service` and `update`: skill **filament-servers**.

## Settings by path

`filament settings get|set <path> <value>` reaches the sections `server`, `agentLoop`, `observability`, `alerts`,
`memory`, `ui`, `telemetry` and `experimental`, the request rules (`rules.resilience.failover`, `rules.cache.ttl`,
`rules.effort.default`…, as the console's Rules page sets them; a provider's or a route's own overrides stay the
console's), and `sessions.resumeAfterRestart`, `sessions.idleWakeMinutes`, `sessions.commitTrailer`,
`codingAgents.autoUpdate`. A value is true, false, a number, JSON or words. A credential is never set here (nor
`rules.headers.set`, the headers every request is sent with), and a host or port change takes effect at the next
restart.

- **New chats' permission mode** is Settings › Permissions › **New chats start in** (Read-only, Ask before changes,
  Edit automatically — the default —, Full access); it writes your defaults' `loop.permissions`, which
  `settings set` does not reach.
- **The model new chats start on** is Settings › General › **New chats start on**, kept for the data folder (every
  device and `filament chat` start on it), or `filament set model.name <model> --defaults`; one chat's model is its
  composer's chip.
- Every Settings row and the path behind it, and where a change applies: skill **filament-settings**. Saved agents and
  orchestrators, skills, connectors and the accounts' plans are in the **Library**, not Settings.
- Experimental's switches, telemetry and memory on or off: the person's choices, changed only when asked.

## Coding agents

Which agents Filament drives and their model names, installing, connecting and signing each in, its accounts
and plans (Library › Accounts & limits), Settings › Coding agents step by step, updates, Filament's tools in each,
why an agent's turn failed and an agent's own `acp` settings: skill **filament-coding-agents**. The commands are in
the table above.

## The desktop app

- It runs Filament as its child and shows the harness in a window; closing the window leaves Filament in the tray.
  **Quit** asks while a turn runs; **Restart** is refused while one runs; a Filament that ended by itself is started
  again within seconds.
- Where a Filament of the same data folder already runs, the app attaches to it: Restart is greyed and Quit leaves
  it running.
- Tray menu: Show the card, Open Filament, **Open in browser** (paired), Open the dashboard, a row per kept machine,
  Restart Filament, Update / Restart to update, Start at logon, Notifications, Check for updates, Quit.
- Updates: the app looks a minute after start and every 6 hours; nothing downloads before **Update**; Settings ›
  About › Updates › **Check now**. It updates itself: `filament update` is for servers.

## In a JetBrains IDE

- The Filament plugin (IntelliJ IDEA, Rider, PyCharm, WebStorm and the rest, 2026.3 or newer) shows the Filament that
  runs on this computer: the IDE, the app and a browser share its chats and running turns. Nothing else is to install:
  it starts the installed Filament (the app, hidden), or installs Filament's server build and runs it behind the IDE,
  updated as new releases come out; usage statistics stay off until its question is answered (in the tool window as it
  installs, else a notification). Installing the app later takes that Filament over with every chat, and the plugin
  removes its server build.
- The **Filament** tool window (right) is a narrow Filament on the IDE window's folder: its chats only, a new chat in
  that folder (a worktree's too, in its project's Space and memory). **Open Full View** (its title bar, or Tools ›
  Open Filament in Editor) opens the whole Filament in an editor tab on the same chat. Its icon wears a badge while
  something there needs you.
- Signing in: with no app running, the IDE pairs itself. While the app runs, the IDE asks the app: its window shows
  **Allow <IDE>?** at the sidebar's foot with three numbers (a notification says so; the IDE's **Open the Filament
  app** opens it), and the IDE shows which to press. The right number lets the IDE answer asks, Allow calls and change
  modes for you, as the app's window does — never pair devices, grant other machines or read keys; a wrong one turns
  the ask away, as it may be another program asking in the IDE's name. **Not now** leaves it as it was; **Type a code
  instead** in the IDE takes a code from the app's Settings › Remote access. An IDE used before the app was installed
  asks so as the app takes its Filament over.
- The IDE does what it does better: a file opens in its editor, Changes' diff in its diff viewer, a terminal in its
  Terminal; its unsaved files are saved as Filament's page takes the focus (where its own setting saves on switching
  apps), and its project is read again as a turn changes files. The page wears the IDE's theme and fonts.
- Its editor's right-click menu: **Ask Filament** (the selection, its file and lines) and **Fix with Filament** (the
  line's errors and warnings) put words in the panel's message box; nothing is sent.
- The IDE's own tools for agents (its inspections, symbols, refactors, run configurations): asked once in the IDE,
  changed in the tool window's ⋮ (skill **filament-connectors**, An IDE's own tools).
- The tool window's ⋮ also holds **Draw Pages Off-Screen** and **Show the Development Filament** (a checkout's).

## Where things live

- Data folder: Windows `%APPDATA%\Filament`; a Mac and Linux `~/.config/filament` (or `$XDG_CONFIG_HOME/filament`); a
  git checkout uses `Filament-dev` on port 20301. `--data-dir` or `FILAMENT_DATA_DIR` names another. One Filament per
  data folder (a second start: exit 6).
- In it: `config.json` (secrets in it encrypted, `enc:v1:`), `secret.key` (never shared; moved with config.json),
  `requests.jsonl` (the request log), `owner.key` and `listening.json` while it runs, `devices.json`, `remotes.json`,
  `desktop\server.log` (what the app's Filament printed), `agents/installed/<id>/<version>` (agents Filament
  installed), `agents/updates.json` (what its updates of them did).
- Filament listens on `http://127.0.0.1:20300`. Node 22.13 or newer runs it from a checkout; the app carries its own.

## Common cases

- **No model answers** (`status` says none can): the person needs a key (`filament keys add anthropic`, `openai`,
  `openrouter`…) or a coding agent they already use (`filament agents`, then connect and sign in).
- **A key was added and chats fail**: `filament keys test <id>` asks the provider; its words say why (a 401 is a
  wrong key; a 429 a plan's limit). "This account or its key has no balance or plan left": recharge it, or sign in
  with a key a plan covers.
- **A coding agent says not signed in**. A signed-out account can list models that cannot answer. After a terminal
  login, run `filament agents check <id>` or choose **Look again** in the tour. To sign in, use
  `filament agents sign-in <id>` or, for Codex, `codex login`.
- **Learning paused**. Check `filament memory`. Use **filament-memory** for model review.
  Explain chat sharing and quota before seeking approval for `--yes`. Verify after saving.
- **Exit 3, or "did not take the owner key"**: the command found another data folder; use the line Filament gave
  you, with its `--data-dir` if it has one.
- **A tool gets 401**: it sends a wrong or old inbound key (`filament print-key`; the four keys before the newest
  still work). **421 "does not name this machine"**: `filament open`, or add the host to `server.allowedHosts`.
  **403 "owner key"** to a script: it must send the owner key; the `filament` command line does.
- **A coding agent works in the home folder**: no project folder reached it; start the chat in a folder.
- **It will not start**: "secret.key … not valid" — restore it from a backup; "config.json is not valid JSON" — fix
  the `config.json.broken-<time>` copy, or remove config.json.
- **Safari cannot open the paired link**: use Chrome, Firefox, Edge or the app.

`filament chat` ends with exit 4 where the agent it drives asks the person something with no terminal: the question
waits in the harness (`filament open`), not here.
