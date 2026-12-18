---
name: filament-machines
description: Load it when the person asks to run a chat or agent on another machine, to answer its chats, what a machine may do here, or why one does not answer. It covers Filament across the person's paired machines: the desk (one chat list, chats in place, Needs you, Ctrl+K), Run on and Bring back, agents, commands and models on another machine, what each machine lets the others do, and versions.
---

# Filament across your machines

Pairing a machine, phone or browser, the ways in (network, Tailscale, an SSH tunnel), devices and the owner key: the
skill **filament-remote-access**. A server, a cloud VM, a Windows host or a Mac with no one at it: set up, kept
running and updated in the skill **filament-servers**. One check run on every machine at once: the skill
**run-everywhere**.

## In seven lines

1. One Filament per computer holds that computer's projects, keys, sign-ins and chats. Another machine's app, browser
   or command line only shows and drives it: a chat, its agents and its terminal stay where that Filament runs.
2. Pairing makes a **device**: a code good for 5 minutes and one claim, made on the machine being reached (skill
   **filament-remote-access**).
3. Grants are the person's: what another machine's agents may do here is switched on by their press. While the desktop
   app runs, Filament refuses pairing codes, grants and loosened settings from a shell (they need the app's own press).
   Say where the switch is; never try to work around the refusal.
4. The owner key (`owner.key`), a device token and a pairing code each let whoever holds one in: print, copy or pass
   one on, or put it on a command line or in an environment variable, only when the person asks for that.
5. From the command line, `filament connect` pairs it with another machine's Filament once; then any command goes
   there with `--machine <name>`: `filament status --machine Studio`.
6. Pair, revoke, forget, grant and copy keys only when the person asked for that very thing.
7. The permission modes, by their labels: **Read-only**, **Edit automatically** (`edit`), **Ask before changes**
   (`ask`), **Full access** (`auto`).

## Words

- **The desk**: the desktop app's window driving other machines' Filaments beside this one. **This computer** is the
  local machine's fixed name in it.
- **Device**: what pairing makes. Scopes: **Full** (drives as the person), **View-only** (reads alone), an **agents'
  device** (another machine's agents, never paired by a code), and a browser on this computer paired by
  `filament open`.
- **Grant pills**: the switches on a machine's card that say what one machine may do on the other.

## Machine map

**Settings › Remote access › Machine map** shows the last check. **To** and **From** are independent.
**Review links** previews the selection. On each machine, **Allow agents** lets agents start chats and run commands as the person. It includes Run on.
`filament desk map` reads saved links and incoming grants locally. Unknown access needs a desktop check.

## The desk

- Once another machine is kept, the top bar shows the **machines chip** (state dot, icon, colour, name, how many of
  its chats wait). Its menu lists each machine with **Ctrl+1…9** (⌘ on a Mac) and **Add a machine…** and
  **Update all machines…**; a machine's **⋯** holds **Colour**, **Icon**, **Show chats in the left bar**,
  `Update Filament on <name> to <version>…`, `Disconnect <name>` / `Connect <name>` and `Remove <name> from this window…`.
- **One chat list**: Now's **Needs you / Working / Done** hold every machine's rows, each with its machine's name;
  under **Projects** a machine's chat stands with the local project of the same git remote. **Group by › Machine**
  groups them. A machine that does not answer keeps its rows, greyed.
- **Left bar**: every machine's chats are listed by default. The filter's **Machines**, a machine's **⋯ › Show chats
  in the left bar**, its **Left bar** pill in Settings › Remote access and `filament desk hide|show <machine>` leave one
  out or list it again (`ui.desk.hidden`, one setting for all four; the filter's This computer alone leaves out all).
  Left out, its chats leave the list, Now and Ctrl+K, but for a Run on chat whose changes wait to come back; its chip
  still counts what waits, and picking it opens that machine. `filament desk` lists each.
- **In place**: pressing another machine's chat shows that machine's own page of it beside this computer's left bar;
  what is sent there runs there. **Open full page** shows that machine whole. The Start's *Your other machines* opens a
  project there the same way (its own Start; the first message starts the chat there), and **Open folder…** beside its
  projects makes a new one, listing that machine's folders. `filament chat --machine <name> <message>`
  starts in **No Project** there. Use `--folder <full path there>` to choose a project.
- **Needs you**: each waiting ask of another machine (its question, a permission, its sub-agents' asks) has a card with
  one button per answer, a words box and **Open**. A plan, a long command, a secret and changes are answered in the
  chat (**Open**). An answer from a View-only device, a tailnet login or a tunnel with no device is refused: pair as
  Full. **Clear** under Done marks those rows seen on their machines too.
- **Ctrl+K** searches chats on each machine that answers, six results each under **On <name>**.
- The tray has a row per machine with its waiting count; a notification opens that machine at the chat.

## Run on: a new chat on another machine

- The Start's chip reads "Start a new chat in <project> on **This computer**". Its menu: **This computer**, **Auto**,
  each machine this Filament's agents keep a device on (its hover says why it would or would not take the chat),
  **Let your chats run on a machine…** (Settings › Remote access here). Desktop app only, and the chat needs a folder.
- **Auto** picks by a clean clone at your commit, how idle and how free the machine is, how many chats work there, and
  whether your model answers there; the chip says "Auto → Studio" and why.
- **Where it runs**: a clean clone there at your commit, with nothing uncommitted here, runs the chat in that clone;
  its changes come back by git. Otherwise a copy of the folder goes, uncommitted work included, after the
  person's **Send** on "Send <project> to <machine>?" (asked once per project and machine, again for a new file in no
  commit). Left behind: what `.gitignore` leaves out, secrets' files, credential folders, submodules, files over 100
  MB. Git LFS files arrive as pointers.
- For a workspace, **Run on** sends the selected repositories together, with their local edits. Check the folder
  names and the files left out before choosing **Send**. Filament asks again about new untracked files and files
  left out of a workspace. A repository added to the project later stays out. If the machine cannot take the
  whole workspace, check its copy grant and Filament version. Keep work inside the listed folders.
- The copy lives on the host under `~/Filament copies/From <machine>/…` (or `FILAMENT_COPIES_DIR`): at most 12 copies
  and 20 GB per sending machine, an idle copy removed after a week. There the chat is listed as "<project> (from
  <machine>)".
- The chat keeps its mode (else that machine's **New chats start in**) and model; its effort goes where the person
  picked it for this chat or the model's id spells it, else that machine's defaults decide; fast, its window and a
  thinking budget set for it go too. A model that does not answer there stops the send once and names the one it
  would use. The first message is words alone: attachments, a brief, `/workflow`, `/plan`, `/goal`, `/steer-fork` and
  @names are refused. So are a new worktree in **Works in** and a chat handed from a Space.
- One copy holds one chat. A turn of a chat whose copy went is refused; the next new chat there sends a fresh copy.
- The machine must allow it. Here: **Agents** on its card, on the line "What this machine may do on <name>" (Run on
  comes with it). Or on it: this computer's card, **Run on** alone.

## Bring back: a Run on chat's changes, here

- Offered once a turn ends: a card "N files changed on Studio" with **Bring back** under the row in Now, and a "↩ N"
  pill on the chat. "Bring back N files from Studio?" brings them in as uncommitted edits: nothing staged or
  committed, HEAD unmoved.
- Where your edits overlap: per file **Keep yours**, **Take its**, or **Both, with markers**.
- In a workspace, **Bring back** checks all the repositories against the copies originally sent. Look for the
  folder at the start of each path, such as `game/version.txt`. If either side changed after the preview, read
  the new preview before choosing again.
- It refuses while the chat still works there, says when it changed again since you looked, and says what the folder
  would not take. A sub-agent's copy on another machine comes back by its own apply, not Bring back.

## Agents, commands and models on another machine

A chat of yours is offered `machine` on these tools whether or not one is paired, so a pairing changes no tool mid-chat:
Filament's list of who the agent tool launches names the machines paired now, and with none paired a call that names
one is refused in words that say how to pair one.

A Codex worker uses the receiving machine's account and history settings. Check `list_machines` before starting.
If it warns that workers run as chats, they can appear in Codex Recents. For separate history, update Filament
on both machines and select a model from a separate Codex profile on the receiving machine.
Worker speed is sent per turn. Without a preference the receiving machine uses its own defaults. If the
machine list warns that speed cannot be passed, update Filament there before using explicit Standard or Fast.

- **The agent tool**: `list_machines: true` lists the machines with their system, load, memory, GPU and clones;
  `machine` runs a sub-agent there, `cwd` picks a folder there (with none: its own copy of this folder), `changes`
  hands it a patch (`running`, `turn`, `uncommitted`, `since:<ref>`); in its own copy, of what the copy holds: an
  edit made after the copy was taken is in neither. A saved agent, a graph task, a provider and a
  context other than none are refused with `machine`. A follow-up goes by `agent_id` alone, where its launch ran: one
  that names `machine` again is refused, and so are words sent while it works.
- Leave out `cwd` to send a workspace. Check the selected folders, new untracked files and exclusions on the copy
  card. A follow-up uses the same remote copy. If the latest changes fail to come back, **Changes** still shows
  the last complete result. Check which result you are applying. With `overlap: "mine"`, run each reported
  `git diff` in the repository it names to see the builder's version. Remote copies take neither `sync` nor
  `send_back`.
- A single-repository copy stays its chat's for half an hour after a turn. Then a new launch may take it, and a
  follow-up whose copy went is refused. In a folder of the person's there (`cwd`), its changes stay there: have it
  commit its own change alone on a branch of its own and push that branch, then fetch it here.
- **A thread there**: the `thread` tool's `machine` starts a chat of its own on that machine, linked to this one, on
  the model named or this chat's where it answers there, in a copy of this folder (the person is asked before a
  project's first copy to a machine) or a folder there. It runs no turn here; the two write letters, held here while
  that machine does not answer; its work in a copy comes back as a branch here. `filament threads start <chat>
  --on-machine <name>` from a terminal. Skill **filament-threads**.
- **Background commands**: `bash_background` (Filament's loop) and `background_command` (Claude Code, Codex, Cursor)
  take `machine` and `cwd`. Up to an hour each, at most 8 at once on a machine. A coding agent's call that asks returns
  as soon as its permission card shows; **Deny**, or a card let go at the turn's end, ends the command. A dropped
  connection stops nothing; where that machine does not answer for 6 minutes, the command is ended here and a stop
  sent there.
- Each runs in this chat's permission mode there, as far as that machine allows: Full access runs unasked only where
  **Without asking** or **Full control** is on; otherwise it acts as Edit automatically. Its asks come to the
  person's chat as "On Studio, it asks to run …" with **Allow** / **Deny**: only the person's press answers.
- A sub-agent silent for 5 minutes is said unreachable; it may still be running there.
- **Models**: with **Models** on, that machine's models appear in the picker under a tab named for it
  (`studio/llama3.3`). Not lent: coding agents' models and models lent from a third machine.
- **Copy keys…** on a machine's card copies chosen provider keys there (nothing ticked at first); **Sign in there…**
  opens that machine's Settings › Coding agents in place.

## What a machine lets the others do

On each machine, Settings › Remote access › Machines › the other machine's card:

- Line *What <machine> may do on this machine* (the person's grants to it): **Agents** (holds **Run on**), **Run on**,
  **Models**, **Without asking**, **Coding agents**, **Full control** (asks first; holds Without asking and Coding
  agents), then **Clear copies** and **Revoke**.
- Line *What this machine may do on <machine>*: **Agents**, **Models**, **Full control**, **Browser** (the chat's
  browser there), **Sign in there…**, **Copy keys…**.
- Everything starts off. Another machine's agents never reach Settings, keys, providers, pairing, devices, the
  terminal or the person's chats, and a chat they started sends no sub-agent or command on to a third machine and
  uses no third machine's models, Full control included.
- Without Full control, their folders are `agentLoop.roots`, else the person's project folders, never a home folder,
  a drive root, a share or credential folders, and memory is off for them. Any call naming Filament's data folder is
  refused in every mode; their agent may read, by its path, only the one file Filament kept for that conversation (a
  part of a Filament tool's answer its program cannot take, such as an image or a sound). Their read, search and `lsp`
  calls, where Filament judges them, never reach a credential folder or a repository's `.git`, and an `lsp` answer
  leaves out places there. Credential folders hold keys, a cloud's or a forge's tokens, a keyring, a browser's profile,
  and each coding agent's sign-in, as Filament's catalogue of agents names its folder (`~/.claude`, `~/.codex`,
  `~/.cursor`, `~/.grok`, `~/.gemini`, `~/.copilot`, `~/.qoder`, `~/.config/glm-acp-agent`…).
- **Without asking**: `auto` runs their work unasked, and such a command can do whatever the person's account there
  can. **Coding agents**: their chats run on that machine's coding agents and sign-ins; Codex's sandbox and Cursor's
  own tools read without asking, as far as the person's account can, and so does Claude Code inside its folder. Codex
  still reads the person's `~/.codex/AGENTS.md` and `~/.codex/skills` there; Cursor's command line loads
  `~/.cursor/mcp.json`. Either only for a machine of yours.
- **Full control**: their chats start in any folder but Filament's data folder and get the person's MCP servers,
  skills and memory there. A command they run can read and change Filament's keys and `owner.key`, and, on a server
  with no app, pair a device of its own that outlasts Full control. Only for a machine of yours.
- Switching **Agents** off stops their running turns and commands, and refuses their next call; **Full control** off
  stops them too, and their next turn is fenced again.

## Watching a delegated thread

A laptop paired with a desktop can **Watch** a thread the desktop started on a build server. The server’s owner
approves one device and one thread in **Settings › Remote access › Thread views**. A view lasts up to 15 minutes.
After a disconnect the viewer tries to read again. If either machine lacks thread views, connect to the host
directly. **Open directly** uses a separate pairing with the host. Use **Add a machine** first if needed.
See **filament-threads** for the CLI commands and history controls.

## Versions

A machine on an older Filament is offered **Update Filament on <name> to <version>…**, and the menu **Update all
machines…**; one on 0.9.85 or older updates over SSH or with `filament update` there (skill **filament-servers**). An
older machine opens its whole page instead of a chat alone.

## Common problems

- **A machine does not answer, a certificate warning, signed out, locked out of pairing**: the ways in, the certificate
  and devices are in the skill **filament-remote-access**.
- **"lets no chat of yours run there"**: Run on (or Agents) is off on that machine's card for this computer.
- **A sub-agent or command finds no clone there**: give `cwd`, or let it work in its own copy; never clone unasked.
- **An unpushed commit there**: push it, or hand `changes: "uncommitted"`.
- **Copy keys does nothing**: the app attached to a Filament it did not start.

## Commands

| Command | Reads only? |
| --- | --- |
| `filament machines [--json]`, `filament desk [list]`, `filament desk map`, `filament status --machine <name>` | yes |
| `filament desk hide\|show <machine>` (its chats in this computer's left bar) | no |
| `filament pair`, `connect`, `disconnect`, `devices` and `open` (pairing and devices; skill **filament-remote-access**) | as there |
| `filament threads start <chat> --brief <words> --on-machine <name> [--copy]` (a thread there; skill **filament-threads**) | no |
| any command with `--machine <name>` or `--url <address>` (or `FILAMENT_MACHINE`): run on that machine's Filament | as the command |

Reads only is not runs unasked: of these, your shell runs only `filament status` unasked, and only with `--json` or
`--help` as flags. `machines`, `desk` and `--machine` ask the person first, as every command outside that list does
(skill **filament-setup**).
