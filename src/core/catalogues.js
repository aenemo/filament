// @ts-check
import { recordAt } from "./parity/traits.js";
import { MEMORY_CHANNELS } from "./memory-channels-probed.js";
// What Filament knows about its destinations before asking them, as data. The coding agents it can drive (over ACP, or
// Codex over its app-server): how each is started, its modes and their aliases, how to log in and install it, the guide
// text the dashboard shows, and the upstream and route a fresh install seeds for it. Settings → Coding agents offers
// them, and Cursor through its SDK, before ACP's registry. And the Qoder cloud's model list, the picker's fallback when
// the account's live list is not available.

/**
 * How a known agent is installed (HarnessV3-ACP AC3-8), its maker's way, for the whole computer: an npm package, or a
 * script for each system; or ACP's registry's way, its program downloaded into Filament's own folder (`registry`: its id
 * there, the agent's own, `viaRegistry`).
 * @typedef {{ npm: string } | { script: { win32: string, posix: string } } | { registry: string }} InstallWay
 */
/**
 * @typedef {object} KnownAgent
 * @property {string} id
 * @property {string} name
 * @property {string[]} [formerNames]  the names it went by before: a connection still named so takes its name as the
 *   settings are read, and an account's `<former> · <account>` takes `<name> · <account>` (services/config/store.js
 *   `withCurrentNames`)
 * @property {"acp" | "codex"} [type]  the upstream type it runs as; ACP when not said
 * @property {string} prefix
 * @property {string} command
 * @property {string[]} args
 * @property {string} mode
 * @property {string} [login]  its CLI's sign-in, as a line to run in a terminal; none where it signs in on its card
 *   alone (Antigravity)
 * @property {Record<string, string[]>} [modeAliases]  an ACP agent's mode ids for agent, plan and ask
 * @property {InstallWay} install
 * @property {string} about  what it is, in a line, as Settings → Coding agents offers it (HarnessV3-ACP AC3-8)
 * @property {string} [registry]  its id in ACP's registry: the registry's entry for it is this one, and its mark
 *   comes from there (HarnessV3-ACP AC3-8)
 * @property {string} [mark]  the registry entry its mark comes from, where it isn't its own
 * @property {string} docs
 * @property {string} notes
 * @property {string} account
 * @property {{ context: string, effort: string, resume: string, tokens: string }} guide
 * @property {string[]} [listModelsArgs]
 * @property {Record<string, string>} [env]
 * @property {"arg" | "session"} [modelSelection]
 * @property {boolean} [nativeTools]
 * @property {{ cmd: string, args?: string[], parse: "claude" | "codex" | "cursor" | "qoder" }} [status]  how its sign-in
 *   is read without a turn: its CLI's status command and the way it says it (core/agent-limits.js `statusReading`)
 * @property {string} [home]  the variable its CLI reads its folder from — its login, its settings, its sessions: an
 *   account of its own is a folder of its own (HarnessV3-ACP AC3-7)
 * @property {string[]} [signIn]  the command that signs it in, run in a terminal where the agent names no way of its
 *   own (HarnessV3-ACP AC3-7)
 * @property {SignInFolders} signInFolders  where its program keeps its sign-in, as its makers' code or documentation
 *   says: credentials folders (core/secret-files.js `CREDENTIAL_FOLDERS`)
 * @property {string} [cancelKeepsWorkFrom]  the version of its adapter from which a turn it cancels keeps what it did,
 *   as probed (HarnessV3-ACP, AC3's drive C6): what is typed while it works can go in at its next step, as the prompt
 *   that carries the turn on (AC-D6); that version and later ones keep it, an earlier one's is not known
 * @property {string} [queueCancelKeepsWorkFrom]  the version of its adapter from which a cancel at a step of the work
 *   that words queued in the turn run under (the prompt the adapter answered on their echo handing the turn over to
 *   theirs) answers their prompt cancelled and keeps what it did, words it never took dropped, as probed: room can be
 *   made at the chat's line in that work too (acp/room-step.js, the lead's X14c); an earlier one's is not known
 * @property {true} [sessionHoldsLine]  its session is handed the chat's compaction line, drawn from its model's window,
 *   as it opens, and keeps it until it opens again (Claude Code's auto-compact window, acp/toolset.js
 *   `claudeCompactWindow`, and the step that makes room at it, acp/room-step.js): another of its models whose window is
 *   another waits for its next turn (`agentHoldsLineInTurn`)
 * @property {string} [thinkingDisplayFrom]  a version of its adapter whose Claude Code was seen taking how it shows its
 *   thinking (`--thinking-display`, HarnessV3-ACP AC-R2): that version and later ones are asked to show it, as recent
 *   models leave it out unless asked; an earlier one's Claude Code may not know the option, and would refuse the
 *   session
 * @property {string} [ownQuietFrom]  a version of its adapter whose Claude Code tells its model of a stretch of steps
 *   with no words to the person by itself (its silent-turn reminder, MT-23) and takes the variable that turns it off
 *   (CLAUDE_CODE_SILENT_TURN_REMINDER): as probed offline on 0.93.0 (scripts/parity-probe.mjs `reminders`), which tells
 *   every model it offers but Haiku after five such steps. That version and later ones are handed the variable at 0 in
 *   every session, as Filament says its own to every Claude session by hook or steer (`ownQuiet`, acp/toolset.js), so
 *   the model is told once
 * @property {string} [idleOffFrom]  the version from which its adapter leaves a session uncompacted while it is idle
 *   where the session's settings say `idleCompaction: false` (`idleOff`): from 0.101.0 it compacts a session of 200K
 *   tokens or more by itself 54 minutes after its last request, unasked and behind the chat Filament keeps; as probed
 *   offline (vet/check.js's idle step), 0.105.0 compacts whatever the setting says, and 0.106.0 and 0.113.0 keep it.
 *   That version and later ones are handed the setting in every session (acp/toolset.js)
 * @property {string} [promptSteersFrom]  the version from which a prompt sent while its turn runs takes the turn over
 *   (`promptSteers`): its running prompt is answered at once and the work goes on under the new one, which it answers
 *   once done, as read live on agy 1.5.14
 * @property {{ from: string, reads: "agy" | "grok" }} [usageCommand]  the version from which its program reports its
 *   plan's usage itself, run as `<program> usage --json`, and whose report it is, read by its own reader (`reads`):
 *   agy's from 1.5.22, as read live (1.5.15 has no such command: adapters/agents/agy-usage.js); grok's from 2.0, as read
 *   live on 2.0.15 (adapters/agents/grok-usage.js)
 * @property {string} [refusalEndsTurnFrom]  the version from which a call refused at its ask ends its turn there, its
 *   model handed nothing of it until its next prompt, and then in its own words as the user's denial, whatever the
 *   answer carried (`refusalEndsTurn`): as probed offline on agy 1.5.15 (scripts/parity-probe.mjs `refusalOutcome`),
 *   both after its reject and after the ask failed in Filament's words
 * @property {boolean} [refusalCancelsTurn]  a call refused at its ask ends its turn there as ACP's `cancelled`, a stop
 *   no cancel of the client's asked for, its model handed nothing of the refusal (`refusalCancels`, which is a
 *   `refusalEndsTurn` too): Grok Build's, as probed offline on 1.0.96 — it says no version over ACP, so this holds for
 *   whichever it runs
 * @property {string} [toolHooksFrom]  the version from which its session runs the hooks before each tool call that a
 *   folder it is opened with holds (`toolHooks`, acp/agy-hooks.js): ACP's `additionalDirectories`, each folder's
 *   `.agents/hooks.json` — as probed offline on agy 1.5.15 (scripts/parity-probe.mjs `agyHooks`): a deny keeps its turn
 *   going, its model reading the reason; an allow leaves its own ask standing. Filament's own folder judges every call
 *   by the chat's switch, its own file tools among them
 * @property {boolean} [sessionsShareProcess]  its sessions in one process share what each holds, as probed offline on
 *   agy 1.5.22 (scripts/parity-probe.mjs `agySessions`): before a call of any of them every session's hooks folder
 *   runs, each answered by its own session's turn; each session's system prompt names every other's folders; and a
 *   server named as another session's is offered under a name of its own. Each conversation runs in a process of its
 *   own (acp/bridge.js `getProcess`), whatever the version: no chat's calls are judged by another's turn, nor its
 *   folders named to another. But a session lives in one process: a conversation that goes on in one another holds
 *   goes where it is, as each process's copy would go on without the other's turns and save over them, and leaves it
 *   there for a process of its own as it goes on in another; both chats' hooks folders run before each of its calls,
 *   which is judged once (acp/bridge.js `#agyAnswered`)
 * @property {boolean} [askPlugin]  its sessions take a plugin folder of Filament's (`_meta.pluginDirs`) whose hook before
 *   every call meets it, so each call comes to the chat's switch, those its own rules run unasked among them: Grok
 *   Build's (acp/grok-ask.js)
 * @property {string[]} [versionArgs]  what its program prints its version with, where it says none over ACP (its
 *   handshake's `agentInfo`): read beside its handshake once a program file (adapters/agents/agent-process.js
 *   `programVersion`), so what holds from a version holds for it. Grok Build's `--version`
 * @property {{ from: string, names: Record<string, string> }} [modelToolNames]  the version from which its model reads
 *   its own tools by other names than its calls are said by over ACP and at its hooks, and those names by the calls'
 *   (`toolNames`): Filament's words to its model name them as it reads them. Grok Build's from 2.0, its unified build on
 *   Cursor's agent harness (probed offline on 2.0.15: the tools its model was sent, and its hook's names for their calls)
 * @property {boolean} [cachedInInput]  the input tokens it reports for a prompt are the whole prompt, what it read
 *   from its cache among them, as its records showed (the owner's chat of 11-11: a second prompt twenty seconds after
 *   a first of 17,096 said 17,273 input and 15,217 cached): its input beside the cache is what is left of them
 * @property {boolean} [onByDefault]  one of the agents a fresh install turns on where its program is found (`seededOn`):
 *   Claude Code, Codex and Grok Build / Cursor. The others are added off, Settings → Coding agents' Connect away
 * @property {string[]} [programs]  the other names its program goes by on another system (`agentKey`): Antigravity's
 *   `antigravity` off Windows
 * @property {string[]} [installDirs]  the folders its maker's installer puts its program in beside the PATH (`~/` the
 *   home), looked in after the PATH (adapters/agents/agent-process.js `commandExists`): a program installed since
 *   Filament started is found there, where the PATH Filament read as it started lacks the folder the install added to
 *   it. Grok Build's `~/.grok/bin`
 * @property {string[]} [formerPrograms]  the names of the program it ran until an update (`agentKey`), which took
 *   its account's folder from `home` alone and none of `homeArg`, `folderEnv` and `folderSignIn`: Antigravity's
 *   `agy_acp_server`, until its card's Update
 * @property {string} [homeArg]  the option its program takes its account's folder from, where it reads no variable
 *   (`agentArgs`): Antigravity's `--gemini-dir`
 * @property {Record<string, string>} [folderEnv]  what an account with a folder of its own also starts with
 *   (`agentLaunchEnv`): Antigravity keeps such an account's sign-in in its folder only as it does over SSH
 * @property {string[]} [folderSignIn]  the command that signs an account with a folder of its own in, in a terminal,
 *   where the agent's own ways can't (`catalogueSignIn`): Antigravity's page can't hand such an account its sign-in, so
 *   `agy acp --login` shows Google's page's address and takes the code it gives
 * @property {string[]} [folderPages]  its own ways to sign in that open a page on this computer, which an account with
 *   a folder of its own can't take (`pagesRefused`): Antigravity's Google and Gemini Enterprise pages, which agy
 *   refuses where it keeps the sign-in in the folder; its key and Agent Platform ways stay
 * @property {Record<string, string>} [ownEnv]  what Filament starts the program it installs with, whatever the account,
 *   which a line to copy sets too (`lineVars`): Antigravity's updater off, as Filament updates it and a program that
 *   replaced itself would no longer be the one its receipt names (adapters/agents/agy-feed.js `AGY_ENV`)
 * @property {{ version: string, why: string }} [minVersion]  the version below which Filament's install of it is told
 *   to update, and why (app/coding-agents.js `outdated`)
 * @property {{ from: string, why: string }} [updateHold]  the version from which Filament's updates of its program
 *   (app/agent-updates.js) take none, and why: a change in it that Filament doesn't handle yet
 * @property {OwnInstructions} [ownInstructions]  the instruction files its own program reads, as the parity probe saw it
 *   read them (scripts/parity-probe.mjs `files`, kept in test/fixtures/agent-traits): Filament gives it the chat's
 *   others in its standing context (`agentOwnInstructions`). An agent with none here is given them all
 * @property {string} [ownAsk]  its own tool for a question to the person, which Filament puts on the page as its ask, as
 *   the parity probe saw its program have it (scripts/parity-probe.mjs `ownTools`): the loop's line on when to ask names
 *   it in its standing context (`agentOwnAsk`). An agent with none here is told no such line
 * @property {true} [servedAsk]  no question tool of its own in the mode Filament runs it in, as the parity probe saw its
 *   program (scripts/parity-probe.mjs `ownTools`, its `tools.own.ask` none): Filament's server serves its main agent
 *   Filament's ask, which the loop's line on when to ask names (`agentServedAsk`). Unprobed, an agent is served none
 * @property {OwnArtifacts} [ownArtifacts]  its own kind of lasting output that only its own app shows, as the parity
 *   probe saw its program make one (scripts/parity-probe.mjs `artifacts`, `tools.own.artifacts`), which nothing Filament
 *   gives it holds back (TL-11): where Filament's artifact tool is given, its standing context names that tool in its
 *   place, and one it writes anyway is said on the chat's page (`agentOwnArtifacts`, `ownArtifactIn`)
 * @property {string} [ownWakes]  its own timer tool, where no switch the parity probe tried holds that back beside
 *   Filament's come_back (scripts/parity-probe.mjs `heldBack`, `tools.held.wakes` false): where come_back stands in, a
 *   main agent's rules ask it to come back with come_back in its place, a sub-agent's to set none (`agentOwnWakes`). An
 *   agent whose own Filament holds back, or that has none, is named none here
 * @property {OwnContext} [ownContext]  what its own program's prompt tells its model of the session, as the parity probe
 *   saw it (scripts/parity-probe.mjs `context`, kept in test/fixtures/agent-traits): Filament's standing context gives
 *   it the rest (`agentOwnContext`). An agent with none here is given it all
 * @property {true} [ownEditTrims]  its own Edit and Write drop the blanks that end each line of what they write — the
 *   last too, where a replacement stops mid-line — in any file but .md and .mdx: where its session keeps them, outside
 *   native mode, its standing context says how to keep a replacement's (`agentOwnEditTrims`)
 * @property {true} [toolsAnew]  a session of it opened again reads its tools as they stand then, as the parity probe saw
 *   (scripts/parity-probe.mjs `toolsMove`, `tools.changeDeclared` not stale): none of the definitions it first read stays
 *   after they change (`agentToolsAnew`). An agent with none here keeps them, as Claude Code does
 */
/**
 * Where an agent's program keeps its sign-in — its token, its OAuth file, its key —, as its makers' code or
 * documentation says, beside its system's keychain where it uses one: what no door of another machine's agents reads
 * and no copy sent to another machine takes (core/secret-files.js `CREDENTIAL_FOLDERS`).
 * @typedef {object} SignInFolders
 * @property {string[]} folders  each from the home folder (`~/`, its names apart by `/`): where it keeps it unless its
 *   variable (`home`) names another
 * @property {string[]} [projects]  the names of those that a project's own settings folder for it takes too (`.claude`:
 *   its settings, commands and agents), which a copy sent takes but for a secret's file by its name
 * @property {string} [none]  why it keeps its sign-in in no folder, where `folders` is empty
 */
/**
 * @typedef {object} OwnContext
 * @property {boolean} [care]  care with actions: what is hard to undo, git's safe ways (the probe's `careWithActions`)
 * @property {boolean} [environment]  the environment whole: date, system, model and the folder's git state
 * @property {boolean} [dateChange]  the day, once it changed since its session began (the probe's
 *   `context.dateChangeReminder`, TS-13)
 */
/**
 * @typedef {object} OwnArtifacts
 * @property {string} tool  what its program calls one (its skill's name)
 * @property {string} shownIn  the one app that opens one
 * @property {string} files  where its program writes one, a path's end (`*` any one name): `ownArtifactIn` finds a
 *   written file by it
 */
/**
 * @typedef {object} OwnInstructions
 * @property {string[]} files  the names it reads in its working folder, as `instructions.files` names them (a folder of
 *   rules among them: `.claude/rules`)
 * @property {string[]} [up]  those it also reads in each folder above, up to its repository's top, where its makers say
 *   so: what no probe or documentation says it reads there is given it, as a file told twice costs less than one lost
 * @property {string[]} [below]  those it reads in a folder below its working folder as its work first reaches there,
 *   where its makers say so (Claude Code's nested CLAUDE.md): Filament tells it a subfolder's others (MT-08)
 * @property {{ folder: string, files: string[] }} [home]  the files it reads in its account's folder wherever it works:
 *   the folder its `home` variable names, else `folder` (`~` the person's home)
 * @property {boolean} [imports]  it reads the files those name to import (`@path`, as Claude Code does)
 * @property {OwnAgain[]} [again]  when it reads them again besides as a new session opens, where its program shows it:
 *   what Filament pins of them is taken again then (adapters/agents/context.js `ownRead`). With none, the pin stands
 *   until a new session: a change it read already is told again at worst, never one it missed left untold
 * @property {"none" | "home"} [off]  what its session still reads where the chat's instruction files are off
 *   (`instructions.load`), as Filament opens it without them: none, or its account folder's files alone. With none
 *   here its program has no way to start without them, and it reads them all still
 */
/**
 * A moment an agent's own program reads its instruction files again: `load`, as it opens a session it held before (in
 * a process of its own, as Claude Code's adapter opens each); `compact`, as it compacts its own context.
 * @typedef {"load" | "compact"} OwnAgain
 */

// Shipped as upstreams on a fresh install (the agents on by default enabled when their CLI is present), re-detectable
// later.
/** @type {KnownAgent[]} */
export const KNOWN_AGENTS = [
  {
    // xAI's coding agent on Cursor's agent harness (Cursor is Grok Build's since 2026-11-30): its program `grok`, an ACP
    // server as `grok agent stdio`, as read offline on 1.0.96 — a process of its own (`--no-leader`), never its shared
    // leader, which a person's own `[cli] use_leader` would join: there a session takes no plugin of Filament's
    // (`askPlugin`), and the chat did not open (probed offline on 1.0.96). Its installer puts it in ~/.grok/bin under the
    // name `agent` as well, the name of Cursor's retired CLI (adapters/agents/agent-process.js `programOfAnother`). Every
    // call comes to the chat's switch, by Filament's hook. Its model and its effort are options of its session. Its
    // unified build (2.0, x.ai/cli/unified: its own feed, which `grok update` then follows) runs on Cursor's harness:
    // read offline on 2.0.15, Filament meets it as it meets 1.0's (its version from its program, `versionArgs`; its
    // tools by Cursor's names, `modelToolNames`; its CreatePlan's plan on Filament's card, asks.js `fromGrokPlan`).
    // Cursor's way too since 12-10 (the owner's: one card, Grok Build / Cursor): 2.0's `grok login` signs in with a Cursor
    // account at cursor.com and offers that plan's models (live on 2.0.15: grok-4.7, grok-4.6, grok-4.5, composer-2.5),
    // so its install is the unified build's, a 1.x is told to update (`minVersion`), and Cursor's CLI is retired for it.
    id: "grok-build",
    name: "Grok Build / Cursor (agent via ACP)",
    formerNames: ["Grok Build (agent via ACP)"],
    prefix: "grok-build",
    command: "grok",
    args: ["agent", "--no-leader", "stdio"],
    installDirs: ["~/.grok/bin"],
    // In Cursor's CLI's place among the agents a fresh install turns on where its program is found.
    onByDefault: true,
    mode: "agent",
    modelSelection: "session",
    // 1.0 names no modes over ACP: a session stays in the one it opened in. 2.0 names its agent mode `default`, beside
    // `plan` and `ask` (probed offline on 2.0.15).
    modeAliases: { agent: ["default"], plan: ["plan"], ask: ["ask"] },
    install: { script: { win32: "irm https://x.ai/cli/unified/install.ps1 | iex", posix: "curl -fsSL https://x.ai/cli/unified/install.sh | bash" } },
    about: "xAI's and Cursor's coding agent, with your Cursor account, your Grok account or an xAI API key.",
    registry: "grok-build",
    docs: "https://docs.grok.com/build/overview",
    notes:
      "Grok Build 2.0 (its unified build, on Cursor's agent harness) as an ACP server (grok agent --no-leader stdio: a process of Filament's own, never Grok's shared leader). Signs in with `grok login` — your Cursor account, or your Grok account — or an XAI_API_KEY. Its models are the ones your plan lists (a Cursor plan's: Grok and Composer models). It reports its exact tokens and each model's window, which Cursor's CLI never did. Every call it makes comes to your chat's switch, by a hook of Filament's, the ones its own rules run without asking too. On Windows Filament has it run its commands in PowerShell (pwsh where it is on your PATH, else Windows PowerShell); where your GROK_SHELL names another shell, each command is asked about. It reads a folder's instruction files only once you trusted the folder in Grok Build, so Filament gives them to it. The plan it proposes in its plan mode comes to your chat as a card: build it, keep planning (with your words), or drop it. It updates itself; a 1.x (xAI's older installer) is told to update to 2.0, which signs in with a Cursor account.",
    login: "grok login",
    signIn: ["grok", "login"],
    home: "GROK_HOME",
    // Its tokens in auth.json, its MCP servers' in mcp_credentials.json, in its folder (Grok Build's authentication
    // guide, github.com/xai-org/grok-build: docs/user-guide/02-authentication.md). A project's .grok/config.toml holds
    // its MCP servers, plugins and permission rules (docs.grok.com/build/settings).
    signInFolders: { folders: ["~/.grok"], projects: [".grok"] },
    // 2.0's `grok whoami --format json` prints what Cursor's `agent status --format json` does (read live on 2.0.15:
    // `isAuthenticated`, `userInfo.email`); 1.0's prints none of it, which can't tell.
    status: { cmd: "grok", args: ["whoami", "--format", "json"], parse: "cursor" },
    // Its turn cancelled while its model thinks after a call: its next prompt carries the call and what it returned
    // (probed offline on 2.0.15), so what is typed while it works can go in at its next step, as on Cursor's CLI.
    cancelKeepsWorkFrom: "2.0.0",
    // A Cursor account signs in from 2.0 alone: a 1.x, from xAI's older installer, is told to update.
    minVersion: { version: "2.0.0", why: "Cursor accounts sign in from Grok Build 2.0, its unified build" },
    // Its plan's window and pay-as-you-go spend, which it says nothing of over ACP: `grok usage --json` from 2.0 (read
    // live on 2.0.15, signed in with a Cursor account).
    usageCommand: { from: "2.0.0", reads: "grok" },
    // Read offline on 1.0.96 (the request its model was sent): care with actions; of the environment its folder, date and
    // system, not its model or git.
    ownContext: { care: true, environment: false },
    // Probed offline on 1.0.96: its ask_user_question, which reaches Filament as its own `_x.ai/ask_user_question`,
    // Filament's ask on the page (acp/bridge.js). 2.0 has it (AskQuestion) in every mode, its agent mode's too, where
    // Cursor's CLI had it in plan mode alone; and no canvas (probed offline on 2.0.15).
    ownAsk: "ask_user_question",
    // Its input is its whole prompt, read offline on 1.0.96 (1,200 input, 1,000 of them from its cache, 1,207 in all):
    // where its total counts more than input and output (its reasoning), this says it.
    cachedInInput: true,
    // Its read-only tools and commands, and a bare mkdir or touch, meet the switch too, by Filament's hook (probed offline
    // on 1.0.96 and 2.0.15).
    askPlugin: true,
    // It says no version over ACP; its program does: `grok 2.0.15 (f5c6f2a85b5a, public 1.0.106) [unified]`.
    versionArgs: ["--version"],
    // From 2.0 its model reads its tools by Cursor's names, which its calls, its hook and its stream still say by Grok's
    // own (probed offline on 2.0.15; EditNotebook is search_replace too, and SwitchMode to plan its enter_plan_mode).
    modelToolNames: {
      from: "2.0.0",
      names: {
        run_terminal_command: "Shell",
        read_file: "Read",
        list_dir: "Glob",
        grep: "Grep",
        write: "Write",
        search_replace: "StrReplace/EditNotebook",
        Delete: "Delete",
        web_search: "WebSearch",
        todo_write: "TodoWrite",
        ask_user_question: "AskQuestion",
        spawn_subagent: "Task",
        get_command_or_subagent_output: "Await",
        search_tool: "GetMcpTools",
        use_tool: "CallMcpTool",
        enter_plan_mode: "SwitchMode",
        exit_plan_mode: "SwitchMode",
        SwitchMode: "SwitchMode",
        CreatePlan: "CreatePlan",
        send_feedback: "SendFeedback",
        Execute: "Execute",
        CreateGoal: "CreateGoal",
        UpdateGoal: "UpdateGoal",
        ListMcpResources: "ListMcpResources",
        FetchMcpResource: "FetchMcpResource",
      },
    },
    // A call refused at its ask ends its prompt there as ACP's `cancelled` (probed offline on 1.0.96, through Filament:
    // the read of a fenced file refused, the turn's stop reason `cancelled`; and on 2.0.15, a command refused at the
    // ask Filament's hook sent it to).
    refusalCancelsTurn: true,
    account: "Your Cursor or Grok account (grok login), or an XAI_API_KEY",
    guide: {
      context:
        "Fixed per model: Grok Build names each model's window in its list (on a Cursor plan grok-4.7 256K, composer-2.5 200K), and Filament's meter and line go by it. Grok Build compacts its conversation itself as it fills.",
      effort:
        "What the plan offers: on a Cursor account 2.0 runs each model at one effort (grok-4.7 at medium) and without fast, and an effort or -fast asked for is said as not applied; on 1.x, a session option of the models that offer one (low … xhigh).",
      resume: "Grok Build lists its sessions, so the #id model suffix continues one; Filament otherwise keeps one session per client chat.",
      tokens: "Exact: input, cache read and write, reasoning and output, per model, from Grok Build itself; it says no cost.",
    },
  },
  {
    id: "qoder",
    name: "Qoder (agent via ACP)",
    prefix: "qoder",
    command: "qodercli",
    args: ["--acp"],
    mode: "yolo",
    modelSelection: "session",
    modeAliases: {
      agent: ["yolo", "auto", "acceptEdits"],
      plan: ["dontAsk", "default"],
      ask: ["dontAsk", "default"],
    },
    install: { npm: "@qoder-ai/qodercli" },
    about: "Qoder's coding agent, on your Qoder credits.",
    registry: "qoder",
    docs: "https://docs.qoder.com/cli/acp",
    notes:
      "Uses your Qoder login (`qodercli login`) and credits. Models: efficient, lite, qwen3.8-max… (see the agent's list). Modes: default, acceptEdits, auto, dontAsk, yolo.",
    login: "qodercli login",
    signIn: ["qodercli", "login"],
    // Its sign-in in its folder (QODER_CONFIG_DIR, else ~/.qoder: docs.qoder.com/cli/authentication), as read in
    // qodercli 1.1.104's bundle: qoder-cli-credentials.json and its .keychain-salt, oauth_creds.json,
    // mcp-oauth-tokens.json. A project's .qoder holds its settings (the bundle's project folder).
    signInFolders: { folders: ["~/.qoder"], projects: [".qoder"] },
    status: { cmd: "qodercli", args: ["status", "-o", "json"], parse: "qoder" },
    account: "Your Qoder account and credits",
    guide: {
      context: "Fixed per model (efficient, lite, qmodel_38max…). No separate setting.",
      effort: "Qoder's models have no effort levels; pick the model instead.",
      resume: "Qoder keeps one session per client chat; it does not list past sessions to clients.",
      tokens: "Qoder reports no usage: counts are the local estimate.",
    },
  },
  {
    id: "qoder-cn",
    name: "Qoder CN (agent via ACP)",
    prefix: "qoder-cn",
    command: "qodercli",
    args: ["--acp"],
    env: { QODERCLI_SITE: "cn" },
    mode: "yolo",
    modelSelection: "session",
    login: "log in inside the Qoder CN desktop app (qoder.cn), or run: QODERCLI_SITE=cn qodercli login",
    signIn: ["qodercli", "login"],
    // Its sign-in in ~/.qoder-cn, the China site's folder in qodercli 1.1.104's bundle, as Qoder's is in ~/.qoder.
    signInFolders: { folders: ["~/.qoder-cn"] },
    status: { cmd: "qodercli", args: ["status", "-o", "json"], parse: "qoder" },
    modeAliases: {
      agent: ["yolo", "auto", "acceptEdits"],
      plan: ["dontAsk", "default"],
      ask: ["dontAsk", "default"],
    },
    install: { npm: "@qoder-ai/qodercli" },
    about: "Qoder's coding agent on qoder.cn, with your China account: the same CLI, run with QODERCLI_SITE=cn.",
    mark: "qoder",
    docs: "https://docs.qoder.cn/cli",
    notes:
      "Your qoder.cn (China) account and credits. Same CLI as the qoder upstream, started with QODERCLI_SITE=cn so it uses the .qoder-cn login, models and endpoints. Log in once via the Qoder CN desktop app or QODERCLI_SITE=cn qodercli login.",
    account: "Your qoder.cn (China) account and credits",
    guide: {
      context: "Fixed per model (efficient, lite, qmodel_38max…). No separate setting.",
      effort: "Qoder's models have no effort levels; pick the model instead.",
      resume: "One session per client chat; no session listing.",
      tokens: "Qoder reports no usage: counts are the local estimate.",
    },
  },
  {
    // Google's coding agent (the owner's of 11-10: Google retired Gemini CLI for Antigravity on 06-18, so Google's models
    // run on Antigravity here, `RETIRED_AGENTS`): Google's agy CLI as an ACP server (`agy acp`, the owner's of 11-22), a
    // program Filament downloads into its own folder from Google's release feed (agy-feed.js), laid over the registry's
    // entry (`install.registry`, its id the registry's: app/coding-agents.js installs, updates and removes it as the
    // registry's). It names its sign-in ways itself (Google, Gemini Enterprise, a Gemini API key, Agent Platform). An
    // account's folder is its `--gemini-dir`: it reads no GEMINI_HOME, which accounts keep as the folder's name.
    id: "antigravity-acp",
    name: "Antigravity (agent via ACP)",
    prefix: "antigravity",
    command: "agy",
    args: ["acp", "--app-data-dir", "antigravity-acp"],
    programs: ["antigravity"],
    formerPrograms: ["agy_acp_server"],
    mode: "agent",
    modelSelection: "session",
    install: { registry: "antigravity-acp" },
    about: "Google's coding agent, with your Google account.",
    registry: "antigravity-acp",
    docs: "https://antigravity.google/docs/ide/extensions",
    notes:
      "Google's Antigravity CLI as an ACP server (agy acp), downloaded from Google's release feed into Filament's own folder (Install on its card; Update when Google ships a newer one). Signs in with Google, Gemini Enterprise, a Gemini API key or Gemini Enterprise Agent Platform: its card offers its own ways; an account added beside the first signs in with Google in a terminal (agy acp --login), its sign-in kept in its own folder. Its models are the ones your plan lists once signed in, each at a thinking level. On Windows it runs its commands in Windows PowerShell. It has sub-agent tools and a timer of its own, which none of its settings turns off: in your chats Filament asks it to use Filament's agent tool and come_back instead. Its harness keeps a program in ~/.gemini/antigravity/bin, whatever its folder.",
    home: "GEMINI_HOME",
    homeArg: "--gemini-dir",
    // agy 1.5 keeps every folder's Google sign-in in one entry of the system's keyring, unless it takes itself to run
    // over SSH: then in the folder, where an added account's must be to be its own.
    folderEnv: { SSH_CONNECTION: "127.0.0.1 0 127.0.0.1 0" },
    // That folder: its `--gemini-dir`, ~/.gemini where none is named (acp/toolset.js `skillPlaces`).
    signInFolders: { folders: ["~/.gemini"] },
    folderSignIn: ["agy", "acp", "--app-data-dir", "antigravity-acp", "--login"],
    folderPages: ["oauth-personal", "oauth-business"],
    ownEnv: { AGY_CLI_DISABLE_AUTO_UPDATE: "1" },
    minVersion: { version: "1.5.1", why: "before 1.5.1 it shows Filament only some of your plan's models, and none Google released since" },
    // The older server's counting, where an answer's total doesn't say (agy 1.5 counts its cache beside its input, and
    // its total says so: updates.js `readUsage`).
    cachedInInput: true,
    promptSteersFrom: "1.5.0",
    usageCommand: { from: "1.5.22", reads: "agy" },
    refusalEndsTurnFrom: "1.5.15",
    toolHooksFrom: "1.5.15",
    // Probed on 1.5.22 (agySessions, offline): two sessions of one process run each other's hooks and are told each
    // other's folders.
    sessionsShareProcess: true,
    // Probed on 1.5.15: AGENTS.md and GEMINI.md, not CLAUDE.md.
    ownInstructions: { files: ["AGENTS.md", "GEMINI.md"] },
    // Probed on 1.5.15: its ask_question, which reaches Filament as ACP's elicitation form, Filament's ask on the page.
    ownAsk: "ask_question",
    // Probed on 1.5.15 (heldBack, offline): its schedule, which none of the switches tried holds back but a custom main
    // agent in place of its own.
    ownWakes: "schedule",
    // Probed on 1.5.15: no care with actions; of the environment its system, date and model, never git; the time now on
    // each of the person's messages, so a day that changed too.
    ownContext: { care: false, environment: false, dateChange: true },
    // Probed on 1.5.29 (toolsMove, offline): opened again on other tools, same process or its own, it lists the new ones
    // alone and keeps their schemas anew.
    toolsAnew: true,
    account: "Your Google account (or a Gemini API key)",
    guide: {
      context: "Fixed per model, as Antigravity says it.",
      effort: "As its models offer it.",
      resume: "Antigravity lists its sessions, so the #id model suffix continues one; Filament otherwise keeps one session per client chat.",
      tokens: "As Antigravity reports them, else the local estimate.",
    },
  },
  {
    id: "claude-code",
    name: "Claude Code (agent via ACP)",
    prefix: "claude-code",
    command: "claude-agent-acp",
    args: [],
    onByDefault: true,
    mode: "agent",
    modelSelection: "session",
    nativeTools: true,
    thinkingDisplayFrom: "0.76.0",
    ownQuietFrom: "0.93.0",
    idleOffFrom: "0.106.0",
    // Probed on 0.93.0 and 0.114.0, on a stand-in for its model (scripts/parity-probe.mjs `lineStep`): a turn cancelled
    // as a call ended keeps the call and its outcome, its `/compact` then compacts them in, and a prompt goes on. Live on
    // 0.114.0 at Anthropic's API (12-05): a turn cancelled after a call's result went on with that result in its next
    // prompt. There a model set while a prompt ran took the agent's request after the one already under way, with no
    // cancel, and a level set so waited for the next prompt: Filament cancels at the step for both (`agentFollowsInTurn`),
    // as a model set in place would leave the reply already on its way on the old model, past the mark that says the
    // switch.
    cancelKeepsWorkFrom: "0.93.0",
    // Probed on 0.117.1 on a stand-in for its model (scripts/parity-probe.mjs `queueCancel`): words queued while a turn
    // ran were taken at a call's end, the turn's prompt answered `end_turn` on their echo, and a cancel at the next call's
    // end answered their prompt `cancelled` with that call and its outcome kept for the prompt that carried it on.
    queueCancelKeepsWorkFrom: "0.117.1",
    // Its session takes the chat's compaction line as its auto-compact window from 0.87.0 (acp/profile.js
    // `COMPACT_WINDOW_FROM`), under every adapter that follows a switch inside its turn.
    sessionHoldsLine: true,
    modeAliases: { agent: ["bypassPermissions", "acceptEdits", "default"], plan: ["plan"], ask: ["default"] },
    install: { npm: "@agentclientprotocol/claude-agent-acp" },
    about: "Anthropic's coding agent, on your Claude Pro or Max plan.",
    registry: "claude-acp",
    docs: "https://github.com/agentclientprotocol/claude-agent-acp",
    notes:
      "Official ACP adapter over the Claude Agent SDK. Claude models only. This is the sanctioned way to use a Claude Pro/Max subscription outside claude.ai: log in once with `claude auth login`. ANTHROPIC_API_KEY works too, billed by the API.",
    login: "claude auth login",
    signIn: ["claude", "auth", "login"],
    home: "CLAUDE_CONFIG_DIR",
    // Its sign-in in .credentials.json in its folder (on macOS where its keychain takes none), and the Anthropic profiles
    // it reads, in ~/.config/anthropic, on Windows %APPDATA%\Anthropic (code.claude.com/docs/en/iam, Credential
    // management). A project's .claude holds its settings, commands and agents.
    signInFolders: { folders: ["~/.claude", "~/.config/anthropic", "~/AppData/Roaming/Anthropic"], projects: [".claude"] },
    // Probed on 0.93.0: CLAUDE.md, CLAUDE.local.md and .claude/rules, not AGENTS.md even alone; as Claude Code's
    // documentation says, the CLAUDE.md and CLAUDE.local.md of each folder above, its account folder's CLAUDE.md, and the
    // files any of them imports. It reads them once a process, and again after it compacts: its program keeps what it read
    // in a cache of the process's own, which its compaction and a cleared session empty (Claude Code 2.x as the Agent SDK
    // ships it), and its adapter opens each session it opens again in a process of its own.
    // Off (`off`), it reads none of them, its account folder's with them: a session opened with CLAUDE_CODE_DISABLE_CLAUDE_MDS
    // (probed 12-17 on the claude.exe of claude-agent-sdk 0.3.300: its requests carry none of them).
    ownInstructions: { files: ["CLAUDE.md", "CLAUDE.local.md", ".claude/rules"], up: ["CLAUDE.md", "CLAUDE.local.md"], below: ["CLAUDE.md"], home: { folder: "~/.claude", files: ["CLAUDE.md"] }, imports: true, again: ["load", "compact"], off: "none" },
    // Probed on 0.93.0: its AskUserQuestion, which its adapter sends as an elicitation form, Filament's ask on the page.
    ownAsk: "AskUserQuestion",
    // Probed on 0.93.0: care with actions, the environment whole, and the day once it changed.
    ownContext: { care: true, environment: true, dateChange: true },
    // Read live on 0.93.0 (Claude Code 2.1.300, 12-02): its Edit's new_string and Write's content lose each line's ending
    // blanks outside .md and .mdx, old_string none — a new_string that stopped on a blank before the file's `{` wrote
    // `,{`, or was refused as the same as its old_string.
    ownEditTrims: true,
    status: { cmd: "claude", args: ["auth", "status"], parse: "claude" },
    account: "Your Claude Pro/Max subscription (Claude Code login) or an ANTHROPIC_API_KEY",
    guide: {
      context:
        "Choose it with the model id: plain ids (sonnet, haiku) use the standard window; ids ending in [1m] (opus[1m], claude-fable-5-2[1m]) use the 1-million-token window — a plain id runs in the standard window whatever window is set for it in Filament. Claude Code reports how full the window is on every request and compacts itself automatically when it gets full.",
      effort:
        "A session setting with the levels listed below. Set it with the model suffix (-low … -max) or the client's effort picker; Filament applies it per turn.",
      resume:
        "Claude Code lists every chat started in its terminal: start a new client chat with model <prefix>sonnet#<id> to continue one. A chat still open in a terminal must be closed first.",
      tokens: "Exact: input, cache read/write, output, cost and context fill come from Claude Code itself.",
    },
  },
  {
    id: "codex",
    name: "Codex",
    type: "codex",
    prefix: "codex",
    command: "codex",
    args: ["app-server"],
    onByDefault: true,
    mode: "agent",
    install: { npm: "@openai/codex" },
    about: "OpenAI's coding agent, on your ChatGPT plan.",
    // The registry's Codex is an ACP adapter for it; Filament drives Codex's own app-server, which says more.
    registry: "codex-acp",
    docs: "https://github.com/openai/codex",
    notes:
      "OpenAI's coding agent, driven over its own app-server (`codex app-server`), the interface Codex's editor extension uses. Signs in with your ChatGPT plan (`codex login`) or an OpenAI API key. Its models and their reasoning efforts, its account and its plan's usage windows come from Codex itself. Modes: agent, plan.",
    login: "codex login",
    signIn: ["codex", "login"],
    home: "CODEX_HOME",
    // Its sign-in in auth.json in its folder, where its system's credential store does not hold it
    // (learn.chatgpt.com/docs/auth).
    signInFolders: { folders: ["~/.codex"] },
    // Probed on 0.163.0: AGENTS.md alone; as Codex's documentation says, the AGENTS.md of each folder from its
    // repository's top down, and its account folder's.
    // Off (`off`), its account folder's alone: a thread opened with project_doc_max_bytes 0 (probed 12-17 with `codex debug
    // prompt-input` 0.163.0: the project's AGENTS.md goes, ~/.codex/AGENTS.md stays, as no switch of its keeps it out).
    ownInstructions: { files: ["AGENTS.md"], up: ["AGENTS.md"], home: { folder: "~/.codex", files: ["AGENTS.md"] }, off: "home" },
    // Probed on 0.163.0: its request_user_input, which its app-server asks as `item/tool/requestUserInput`, Filament's ask
    // on the page.
    ownAsk: "request_user_input",
    // Probed on 0.163.0: what is destructive said, never force-pushing; of the environment its date and system, not its
    // model or git; the day at each step (read from its source: its world state is built anew for each).
    ownContext: { care: false, environment: false, dateChange: true },
    // Probed on 0.177.1 (toolsMove, offline): a thread opened again on other tools, same process or its own, declares the
    // new ones alone in exec's newest description; the old ones stay only in its history.
    toolsAnew: true,
    status: { cmd: "codex", args: ["login", "status"], parse: "codex" },
    account: "Your ChatGPT Plus/Pro/Team plan (codex login) or an OpenAI API key",
    guide: {
      context:
        "Fixed per model. Codex reports how full the window is after every turn and compacts its thread itself when it fills.",
      effort:
        "Per turn, from the levels each model lists (low … xhigh): pick the …-low … -xhigh model id, or set it with the client's effort picker.",
      resume:
        "Codex keeps its threads on disk, and the #id model suffix continues one. Filament otherwise keeps one Codex thread per chat, and picks it up again after a restart.",
      tokens: "Exact: input, cached input and output tokens come from Codex itself.",
    },
  },
];

/**
 * An agent ACP's registry offers, which Filament ships no entry of, as the parity probe saw its program
 * (scripts/parity-probe.mjs `--upstream`, kept in test/fixtures/agent-traits): `program` its name as `agentKey` reads
 * it, and only those of a known agent's traits the probe shows.
 * @typedef {Pick<KnownAgent, "ownInstructions" | "ownContext" | "servedAsk" | "ownAsk" | "ownArtifacts" | "ownWakes" | "signInFolders"> &
 *   { id: string, program: string }} ProbedAgent
 */
/**
 * The registry's agents probed (`ProbedAgent`), whose traits act as a known agent's do (`currentAgent`). Settings →
 * Coding agents installs and connects each from the registry: nothing seeds or detects them.
 * @type {readonly ProbedAgent[]}
 */
export const PROBED_AGENTS = Object.freeze([
  {
    // GLM Agent (Z.AI's), probed on 1.17.1.
    id: "glm-acp-agent",
    program: "glm-acp-agent",
    // AGENTS.md alone of the instruction files, with others or alone.
    ownInstructions: { files: ["AGENTS.md"] },
    // Care with actions; of the environment its folder, date and system, not git's state.
    ownContext: { care: true, environment: false },
    // No question tool of its own, so Filament's ask is served it.
    servedAsk: true,
    // The key `glm-acp-agent --setup` writes, credentials.json in ${XDG_CONFIG_HOME:-~/.config}/glm-acp-agent (its
    // README, and dist/llm/credentials.js of 1.17.1).
    signInFolders: { folders: ["~/.config/glm-acp-agent"] },
  },
  {
    // GitHub Copilot CLI, probed offline on 1.0.114 (scripts/parity-probe.mjs `COPILOT`).
    id: "github-copilot-cli",
    program: "copilot",
    // Of the environment its folder, date, system, model and git's root; the time beside each of the person's messages, so
    // a day that changed too; what is destructive said, not git's force-push.
    ownContext: { care: false, environment: true, dateChange: true },
    // Its ask_user is never offered over ACP (its ACP sessions declare no host that answers it), so Filament's ask is served it.
    servedAsk: true,
    // Its token in its system's keychain, else in config.json in its folder, COPILOT_HOME's, else ~/.copilot (GitHub's
    // docs: copilot-cli/set-up-copilot-cli/authenticate-copilot-cli, copilot-cli-reference/cli-config-dir-reference).
    signInFolders: { folders: ["~/.copilot"] },
  },
]);

/**
 * Cursor through its official SDK, inside Filament's process (HarnessV3-ACP AC3-8): an entry of Settings → Coding agents
 * beside Grok Build / Cursor, and the way Cursor keeps more than one account — each is a key Cursor makes. Not a known
 * agent: nothing detects it or seeds it on a fresh install. Experimental since the owner's of 11-10 (`cursorSdkOn`): its
 * agent approves its own tools, which Filament can only swap for its own, where Grok Build / Cursor asks the chat's
 * switch. It is Cursor still (`agentKey`), as Cursor's retired CLI was.
 */
export const CURSOR_SDK = {
  id: "cursor-sdk",
  name: "Cursor (official SDK)",
  type: /** @type {const} */ ("cursor-sdk"),
  prefix: "cursor-sdk",
  about: "Cursor's agent inside Filament, through Cursor's SDK. Each account is a key Cursor makes, so it keeps more than one.",
  /** @type {InstallWay} */
  install: { npm: "@cursor/sdk" },
  mark: "cursor",
  docs: "https://www.npmjs.com/package/@cursor/sdk",
  /** @type {SignInFolders} */
  signInFolders: { folders: [], none: "each account is a key Cursor makes, kept in Filament's own settings" },
};
/**
 * The coding agents Settings → Coding agents offers before ACP's registry's, in its order (HarnessV3-ACP AC3-8), Cursor's
 * SDK among them; `agentCatalogue` is what a config offers of it.
 * @type {readonly (KnownAgent | typeof CURSOR_SDK)[]}
 */
// Cursor's CLI no more (`RETIRED_AGENTS`): Grok Build / Cursor in its place, Cursor's SDK beside it.
export const AGENT_CATALOGUE = ["claude-code", "codex", "grok-build", "cursor-sdk", "antigravity-acp", "qoder", "qoder-cn"].map(
  (id) => /** @type {KnownAgent | typeof CURSOR_SDK} */ (id === CURSOR_SDK.id ? CURSOR_SDK : KNOWN_AGENTS.find((a) => a.id === id)),
);
/**
 * Whether Cursor's SDK is a way of Cursor's here: Settings › Experimental's switch for it (`experimental.cursorSdk`, the
 * owner's of 11-10), off by default — Cursor runs as Grok Build / Cursor.
 * @param {any} cfg
 */
export const cursorSdkOn = (cfg) => cfg?.experimental?.cursorSdk === true;
/**
 * Whether an upstream is held off by that switch: one on Cursor's SDK while it is off. Nothing reaches Cursor through it
 * then — no turn, no models asked, no sign-in read, no test.
 * @param {any} cfg @param {any} u
 */
export const cursorSdkHeld = (cfg, u) => u?.type === "cursor-sdk" && !cursorSdkOn(cfg);
/** Where that switch is, as a sentence names it. */
export const CURSOR_SDK_SWITCH = "Settings › Experimental (Cursor through its SDK)";
/**
 * What Filament says of an upstream on Cursor's SDK while its switch is off: what stands in, and where it goes on. True
 * at every place — a sign-in, a check, a test, an install; where a model was picked, `routing.js offWhy` adds the other
 * way out.
 */
export const CURSOR_SDK_OFF = `Cursor through its SDK is off: Cursor runs as Grok Build / Cursor here. Turn it on in ${CURSOR_SDK_SWITCH}`;
/**
 * The catalogue a config offers (`AGENT_CATALOGUE`): Cursor's SDK only where its switch is on (`cursorSdkOn`).
 * @param {any} cfg @returns {readonly (KnownAgent | typeof CURSOR_SDK)[]}
 */
export const agentCatalogue = (cfg) => (cursorSdkOn(cfg) ? AGENT_CATALOGUE : AGENT_CATALOGUE.filter((a) => a.id !== CURSOR_SDK.id));
/**
 * The agents' programs a Filament release was tested with (adapters/agents/tested.js): the build's own file, and the
 * release's asset of the same name, which the Filament before reads as it updates to that release
 * (services/updates.js `fetchTested`).
 */
export const TESTED_ASSET = "tested-agents.json";
/**
 * A release's set at most: the build's is about 60 KB, Claude's adapter's tree the most of it. One larger is refused in
 * words, never cut: by the update that fetches it, and by the Filament it is handed to (app/agent-updates.js `prepare`).
 */
export const TESTED_MAX_BYTES = 1024 * 1024;
/**
 * The command that installs an agent of the catalogue on `platform`, its maker's way (HarnessV3-ACP AC3-8): the program
 * with its arguments, and the line a person would type. Null where none is known, and for one ACP's registry installs
 * (`viaRegistry`: Settings → Coding agents downloads its program). An npm package installs at `version` where one is
 * given — an update's, the registry's (AF3) — else at its latest.
 * @param {{ install?: InstallWay } | null | undefined} a @param {string} platform  `process.platform`
 * @param {string | null} [version]
 * @returns {{ argv: string[], line: string } | null}
 */
export function installCommand(a, platform, version = null) {
  const w = a?.install;
  if (!w || "registry" in w) return null;
  if ("npm" in w) {
    const argv = ["npm", "install", "-g", version ? `${w.npm}@${version}` : w.npm];
    return { argv, line: commandLine(argv, {}, platform) };
  }
  const win = platform === "win32";
  const script = win ? w.script.win32 : w.script.posix;
  return { argv: win ? ["powershell.exe", "-NoProfile", "-Command", script] : ["sh", "-c", script], line: script };
}
/**
 * Whether a known agent installs ACP's registry's way (`InstallWay`'s `registry`): its program downloaded into Filament's
 * own folder, so detection never finds it on the PATH and no template starts it by its name — Settings → Coding agents
 * installs and connects it.
 * @param {{ install?: InstallWay } | null | undefined} a
 */
export const viaRegistry = (a) => !!a?.install && "registry" in a.install;
/**
 * The agents Filament drives no more, by their id in ACP's registry, with why (the owner's of 11-10): Settings → Coding
 * agents lists none of them, and an upstream of one still in the settings says so on its card, on or off, with what
 * becomes of it (the Fable 5.2 re-read's finding 7: only the list to add said it, in words that were not so of every
 * connection) — the page's words, by whether it leaves the settings once off (app/coding-agents.js `retired`, from
 * services/config/store.js `retiredHolds`).
 * @type {Readonly<Record<string, string>>}
 */
export const RETIRED_AGENTS = Object.freeze({
  gemini: "Gemini CLI: Google retired it for Antigravity (June 2026), so Filament runs Google's models on Antigravity.",
  // Its saved connections moved onto Grok Build / Cursor (app/cursor-moved.js).
  cursor: "Cursor's CLI: Cursor and Grok Build are one agent now, and Grok Build 2.0 signs in with your Cursor account, so Filament runs Cursor on Grok Build / Cursor.",
});
/**
 * Each retired agent as the catalogue knew it, so what an install seeded for it (`agentUpstream`, `agentRoute`) can be
 * told from what a person set on it since (services/config/store.js `retiredHolds`), and where it keeps its sign-in
 * (`signInFolders`), which stays on the person's computer after Filament drives it no more. Its program is still that
 * agent's (`agentKey`), by its command or its other names (`programs`).
 * @type {Readonly<Record<string, Pick<KnownAgent, "id" | "name" | "prefix" | "command" | "programs" | "args" | "listModelsArgs" | "mode" | "modeAliases" | "signInFolders">>>}
 */
export const RETIRED_SEEDS = Object.freeze({
  gemini: {
    id: "gemini",
    name: "Gemini CLI (agent via ACP)",
    prefix: "gemini",
    command: "gemini",
    args: ["--acp"],
    mode: "yolo",
    modeAliases: { agent: ["yolo", "autoEdit"], plan: ["plan"], ask: ["plan", "default"] },
    // Its sign-in in oauth_creds.json in ~/.gemini (gemini-cli's packages/core/src/config/storage.ts
    // `getOAuthCredsPath`); a project's .gemini/settings.json holds its settings (its docs/reference/configuration.md).
    signInFolders: { folders: ["~/.gemini"], projects: [".gemini"] },
  },
  // Cursor's CLI (the owner's of 12-10), as 0.9.90 and the releases before it seeded it: the connection an install
  // seeded, off where its program was not found and holding nothing of the person's, goes as the settings are read, so a
  // person who never ran it is moved and told nothing (app/cursor-moved.js moves the rest). Its program was `agent`,
  // `cursor-agent` too.
  cursor: {
    id: "cursor",
    name: "Cursor (agent via ACP)",
    prefix: "cursor",
    command: "agent",
    programs: ["cursor-agent"],
    args: ["acp"],
    listModelsArgs: ["--list-models"],
    mode: "agent",
    modeAliases: { agent: ["agent"], plan: ["plan"], ask: ["ask"] },
    // Its tokens, where its system's keychain does not hold them, as Cursor's staff said on its forum: auth.json in
    // ~/.cursor on macOS (forum.cursor.com/t/167325), in ${XDG_CONFIG_HOME:-~/.config}/cursor on Linux
    // (forum.cursor.com/t/173376). Where on Windows: none found in its docs or its forum. A project's .cursor holds its
    // rules and hooks.
    signInFolders: { folders: ["~/.cursor", "~/.config/cursor"], projects: [".cursor"] },
  },
});
/**
 * Every agent the catalogue names, each once, with where it keeps its sign-in (`signInFolders`): the known agents,
 * Cursor's SDK, the registry's agents probed and the retired ones. core/secret-files.js `CREDENTIAL_FOLDERS` holds each
 * folder.
 * @type {readonly { id: string, signInFolders: SignInFolders }[]}
 */
export const AGENT_SIGN_INS = Object.freeze([...new Map([...KNOWN_AGENTS, CURSOR_SDK, ...PROBED_AGENTS, ...Object.values(RETIRED_SEEDS)].map((a) => [a.id, a])).values()]);
/**
 * The upstream an entry of the catalogue connects as (HarnessV3-ACP AC3-8): a known agent's as detection makes it;
 * Cursor's SDK route with no key yet, its account signed in next.
 * @param {KnownAgent | typeof CURSOR_SDK} a @param {{ enabled?: boolean }} [opts]
 */
export function catalogueUpstream(a, { enabled } = {}) {
  if (a.type !== "cursor-sdk") return agentUpstream(/** @type {KnownAgent} */ (a), { enabled });
  return {
    id: a.id,
    name: a.name,
    type: a.type,
    enabled: enabled ?? true,
    apiKey: "",
    acp: { permissions: "allow-all", clientBridge: "prompts", thoughts: "auto", toolActivity: "text", cwdSource: "client", mode: "agent" },
  };
}
/**
 * The entry of Settings → Coding agents an agent upstream is a card of (HarnessV3-ACP AC3-8): Cursor's SDK route
 * apart from Cursor's retired CLI; a known agent's own upstream (its id, run the agent's way), and a retired agent's
 * seeded one (`RETIRED_SEEDS`, over ACP); one connected from ACP's registry (its id is the registry's); else, as an
 * account added beside one is, the agent its command runs.
 * @param {{ id?: string, type?: string, acp?: { command?: string } } | null | undefined} u
 * @param {ReadonlySet<string>} registryIds
 * @returns {string}
 */
export function entryOf(u, registryIds) {
  if (u?.type === "cursor-sdk") return CURSOR_SDK.id;
  const id = String(u?.id || "");
  const known = KNOWN_AGENTS.find((a) => a.id === id);
  if ((known && (known.type || "acp") === u?.type) || (Object.hasOwn(RETIRED_SEEDS, id) && u?.type === "acp") || registryIds.has(id)) return id;
  return agentKey(u);
}

/**
 * Whether a fresh install, and detection after it, turns a known agent on: its program is here and it is one of the
 * agents on by default (`onByDefault`). Every other one is added off, with its route on, so a name of it says the
 * agent is off rather than matching nothing.
 * @param {{ installed?: boolean, onByDefault?: boolean }} a
 */
export const seededOn = (a) => !!a.installed && a.onByDefault === true;

// The upstream and the route a fresh install seeds for a known agent (`installed` is what detection found); Settings →
// Coding agents makes a registry agent's the same way (HarnessV3-ACP AC3-8).
/**
 * @param {Pick<KnownAgent, "id" | "name" | "command" | "args" | "mode"> &
 *   Partial<Pick<KnownAgent, "type" | "env" | "listModelsArgs" | "modelSelection" | "modeAliases">> &
 *   { installed?: boolean }} a
 * @param {{ enabled?: boolean }} [opts]
 */
export function agentUpstream(a, { enabled } = {}) {
  const type = a.type || "acp";
  return {
    id: a.id,
    name: a.name,
    type,
    baseUrl: "",
    apiKey: "",
    authStyle: "auto",
    enabled: enabled ?? a.installed ?? false,
    discoverModels: true,
    models: [],
    rules: {},
    acp: {
      command: a.command,
      args: a.args,
      env: a.env || {},
      ...(type === "acp"
        ? {
            listModelsArgs: a.listModelsArgs || [],
            authenticate: false,
            modelSelection: a.modelSelection || "arg",
            mode: a.mode,
            modeAliases: a.modeAliases,
          }
        : { mode: a.mode }),
      permissions: "allow-all",
      thoughts: "auto",
      toolActivity: "text",
      cwdSource: "client",
    },
  };
}
/**
 * @param {{ id: string, prefix: string, installed?: boolean }} a
 * @param {{ enabled?: boolean }} [opts]
 */
export function agentRoute(a, { enabled } = {}) {
  return {
    match: `${a.prefix}/*`,
    upstream: a.id,
    upstreamModel: "{1}",
    format: "auto",
    fallbacks: [],
    discoverPrefixes: [],
    enabled: enabled ?? a.installed ?? false,
    rules: {},
  };
}
/**
 * Which coding agent an upstream runs, whichever way it reaches it (HarnessV3-ACP AC3-6): Cursor through its SDK or its
 * retired CLI is Cursor, Qoder's two sites are Qoder, a retired agent's program is still that agent's (`RETIRED_SEEDS`),
 * an ACP agent Filament doesn't know is its command. Two upstreams of one agent are two of its logins: a turn one's
 * plan stopped can go on in the other.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 * @returns {string}
 */
export function agentKey(u) {
  if (u?.type === "codex") return "codex";
  if (u?.type === "cursor-sdk") return "cursor";
  const cmd = programName(u);
  /** @param {{ command: string, programs?: string[], formerPrograms?: string[] }} a */
  const runs = (a) => [a.command, ...(a.programs || []), ...(a.formerPrograms || [])].some((n) => n.toLowerCase() === cmd);
  return KNOWN_AGENTS.find((a) => (a.type || "acp") === "acp" && runs(a))?.id || Object.values(RETIRED_SEEDS).find(runs)?.id || cmd || "agent";
}
/** @type {readonly import("./switch-kind.js").SwitchPart[]} */
const MODEL_AND_EFFORT = Object.freeze(["model", "effort"]);
/** @type {readonly import("./switch-kind.js").SwitchPart[]} */
const FOLLOWS_NONE = Object.freeze([]);
/**
 * What of a change of the chat's model a coding agent follows inside its running turn (the owner's of 12-05: "i should
 * be able to switch models and efforts in a running turn"), as the parts of it its next step sends (core/switch-kind.js
 * `SwitchPart`): Codex names the model and the effort at each `turn/start` on a thread, so a turn interrupted at a quiet
 * step goes on in the same thread on another of its models or levels (app/acp-turn.js `followInTurn`); an agent over
 * ACP whose cancel keeps what its turn did (`cancelKeepsWorkFrom`: Claude Code and Grok Build / Cursor from the
 * versions probed first) is cancelled at its next step, set on the change and carried on in the same session (acp/room-step.js
 * `follow`). None for every other agent: its next turn takes the change (`agentFollowsNoneWhy` says why). A move to
 * another engine, provider or account each one follows, by ending its turn there. `declared`: what its program declared
 * at its last start (acp/profile.js `readProfile`), its adapter's version read against the catalogue's
 * (`cancelKeepsWorkFrom`), so an adapter older than the first probed follows none; null where it never started here, the
 * catalogue's word for the program Filament installs standing in.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 * @param {{ cancelKeepsWork?: boolean } | null} [declared]
 * @returns {readonly import("./switch-kind.js").SwitchPart[]}
 */
export function agentFollowsInTurn(u, declared = null) {
  if (u?.type === "codex") return MODEL_AND_EFFORT;
  const known = confirmedOf(u);
  const keeps = declared ? declared.cancelKeepsWork === true : !!known.cancelKeepsWorkFrom;
  return keeps ? MODEL_AND_EFFORT : FOLLOWS_NONE;
}
/**
 * Why a coding agent follows no change of the chat's model or effort inside its running turn (`agentFollowsInTurn`
 * none), as the switch's card says it beside its next turn, the one way it offers: the adapter it declared at its last
 * start is older than the first seen to keep a turn's work when cancelled at a step, or no drive has seen it keep one.
 * Null where it follows them.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 * @param {{ cancelKeepsWork?: boolean, agent?: { version?: string } | null } | null} [declared]
 * @returns {string | null}
 */
export function agentFollowsNoneWhy(u, declared = null) {
  if (agentFollowsInTurn(u, declared).length) return null;
  const from = confirmedOf(u).cancelKeepsWorkFrom;
  const ran = declared?.agent?.version || null;
  // The version its program prints (`versionArgs`: Grok Build's), else the one its ACP side declared (Claude Code's adapter).
  const what = versionArgsOf(u) ? "its program" : "its adapter";
  return from && ran
    ? `${what} ${ran} is older than ${from}, the first seen to keep a turn's work when paused at a step`
    : "Filament has not seen it keep a turn's work when paused at a step";
}
/**
 * Whether a coding agent's session keeps the chat's compaction line of the window its turn began in until it opens
 * again (`sessionHoldsLine`: Claude Code), so that inside its turn a model of a smaller window would be filled past
 * it with no room made, and one of a bigger made room at too low a line: such a change waits for its next turn, which
 * draws the line from the new window. Codex sizes its own context to each of its models.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 */
export function agentHoldsLineInTurn(u) {
  return confirmedOf(u).sessionHoldsLine;
}
/**
 * An upstream's program by its name alone: its command's file, without its folder or its extension, in lower case.
 * @param {{ acp?: { command?: string } } | null | undefined} u
 */
function programName(u) {
  return (
    String(u?.acp?.command || "agent")
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.(cmd|exe|bat|ps1|par)$/i, "")
      .toLowerCase() || ""
  );
}
/**
 * The agent of the catalogue an upstream runs, as its program is now (`formerPrograms`): null for one that still runs
 * the program the agent ran until an update, which reads its folder as it did then. Else a registry agent probed
 * (`PROBED_AGENTS`), by its program's name over ACP; null for any other.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 * @returns {(Partial<KnownAgent> & { id: string }) | null}
 */
function currentAgent(u) {
  const known = KNOWN_AGENTS.find((a) => a.id === agentKey(u)) || null;
  const cmd = programName(u);
  if (known) return !(known.formerPrograms || []).some((n) => n.toLowerCase() === cmd) ? known : null;
  return (u?.type || "acp") === "acp" ? PROBED_AGENTS.find((p) => p.program === cmd) || null : null;
}

/** @typedef {{ project: string, epoch: string, after: number, at: number, page?: { from: number, since: number, id: number, max: number } }} BriefingCursor */
/** The newest measured channel at this version. @param {any} upstream @param {string} [version] */
export function memoryChannelFor(upstream, version) {
  const agent = currentAgent(upstream);
  return agent ? recordAt(MEMORY_CHANNELS[agent.id] || [], version)?.channel ?? null : null;
}
/**
 * What an account with a folder of its own starts with beside the folder's variable (`folderEnv`); none for any other.
 * @param {{ type?: string, acp?: { command?: string, home?: string } } | null | undefined} u
 * @returns {Record<string, string>}
 */
function folderVars(u) {
  return String(u?.acp?.home || "").trim() ? { ...(currentAgent(u)?.folderEnv || {}) } : {};
}
/**
 * What drives saw of an upstream's agent beyond what it declares (HarnessV3-ACP AC-D5): the adapter version from
 * which a turn it cancels keeps what it did, as probed (`cancelKeepsWorkFrom`, AC3's drive C6), and from which a cancel
 * in the work words queued in the turn run under keeps it too (`queueCancelKeepsWorkFrom`), whether its session keeps the chat's compaction line it was opened with (`sessionHoldsLine`),
 * the adapter version from which its Claude Code takes how
 * it shows its thinking (`thinkingDisplayFrom`, AC-R2), and the one from which its Claude Code tells its model of a
 * quiet stretch by itself (`ownQuietFrom`, MT-23), and the one from which its adapter keeps an idle session
 * uncompacted at its session's word (`idleOffFrom`), whether the input it reports holds what it read from its
 * cache (`cachedInInput`), and the version from which a prompt sent while its turn runs takes the turn over
 * (`promptSteersFrom`, the program it runs now's: never the one it ran until an update), and the version from which
 * its program reports its plan's usage itself and whose report it is (`usageCommandFrom`, `usageReads`: the same
 * program's), and the agent whose
 * probed tool limits hold for it (`toolLimitsOf`, its catalogue id: core/tool-limits.js reads them by its program's
 * version), and the version from which a refusal at its ask ends its turn (`refusalEndsTurnFrom`, the same
 * program's), and whether such a refusal ends it as ACP's `cancelled` (`refusalCancelsTurn`, the same program's), and
 * the version from which its session runs an added folder's hooks before its tool calls (`toolHooksFrom`, the same
 * program's), and whether its sessions take Filament's plugin whose hook asks before every call (`askPlugin`), and
 * whether its sessions in one process share what each holds (`sessionsShareProcess`, whichever program it runs), and
 * the version from which its model reads its tools by names of their own (`modelToolNames`, the program it runs now's) —
 * an agent over ACP that the catalogue knows, by its command; of a registry agent probed (`PROBED_AGENTS`), by its
 * program's name, its tool limits alone.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 * @returns {{ cancelKeepsWorkFrom: string | null, queueCancelKeepsWorkFrom: string | null, sessionHoldsLine: boolean, thinkingDisplayFrom: string | null, ownQuietFrom: string | null, idleOffFrom: string | null, cachedInInput: boolean, promptSteersFrom: string | null, usageCommandFrom: string | null, usageReads: "agy" | "grok" | null, toolLimitsOf: string | null, refusalEndsTurnFrom: string | null, refusalCancelsTurn: boolean, toolHooksFrom: string | null, askPlugin: boolean, sessionsShareProcess: boolean, modelToolNames: { from: string, names: Record<string, string> } | null }}
 */
export function confirmedOf(u) {
  const acp = (u?.type || "acp") === "acp";
  const known = acp ? KNOWN_AGENTS.find((a) => a.id === agentKey(u)) : null;
  const now = known && currentAgent(u);
  /** A registry agent probed, where the catalogue knows none. */
  const probed = acp && !known ? currentAgent(u) : null;
  return {
    cancelKeepsWorkFrom: known?.cancelKeepsWorkFrom || null,
    queueCancelKeepsWorkFrom: known?.queueCancelKeepsWorkFrom || null,
    sessionHoldsLine: known?.sessionHoldsLine === true,
    thinkingDisplayFrom: known?.thinkingDisplayFrom || null,
    ownQuietFrom: known?.ownQuietFrom || null,
    idleOffFrom: known?.idleOffFrom || null,
    cachedInInput: known?.cachedInInput === true,
    promptSteersFrom: (now && now.promptSteersFrom) || null,
    usageCommandFrom: (now && now.usageCommand?.from) || null,
    usageReads: (now && now.usageCommand?.reads) || null,
    // Only the program its probes ran: a former program's versions are another program's numbers.
    toolLimitsOf: (now || probed)?.id || null,
    refusalEndsTurnFrom: (now && now.refusalEndsTurnFrom) || null,
    refusalCancelsTurn: !!now && now.refusalCancelsTurn === true,
    toolHooksFrom: (now && now.toolHooksFrom) || null,
    askPlugin: known?.askPlugin === true,
    sessionsShareProcess: known?.sessionsShareProcess === true,
    modelToolNames: (now && now.modelToolNames) || null,
  };
}
/**
 * What an upstream's program prints its version with, where its agent says none over ACP (`versionArgs`): the
 * catalogue's agent's, as its program is now; null for any other.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 * @returns {string[] | null}
 */
export function versionArgsOf(u) {
  const now = (u?.type || "acp") === "acp" && KNOWN_AGENTS.some((a) => a.id === agentKey(u)) ? currentAgent(u) : null;
  return now?.versionArgs ? [...now.versionArgs] : null;
}
/**
 * The variable an upstream's agent reads its folder from (HarnessV3-ACP AC3-7): `CLAUDE_CONFIG_DIR` for Claude Code,
 * `CODEX_HOME` for Codex, `GEMINI_HOME` for Antigravity. Null for an agent that keeps one login on a computer (Qoder, one
 * Filament doesn't know) and for Cursor's SDK route, whose account is its key.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 * @returns {string | null}
 */
export function agentHomeVar(u) {
  if (u?.type === "cursor-sdk") return null;
  const agent = agentKey(u);
  return KNOWN_AGENTS.find((a) => a.id === agent)?.home || null;
}
/**
 * The instruction files an upstream's agent reads itself (`ownInstructions`), with its account's folder where it starts
 * with one named (`folder`: the variable its CLI reads, as `env` and its own variables set it), for the files it reads
 * there. Null for an agent the catalogue says none of: no probe saw what its program reads, and Cursor's SDK route is
 * not its CLI.
 * @param {{ type?: string, acp?: { command?: string, env?: Record<string, unknown>, home?: string } } | null | undefined} u
 * @param {Record<string, unknown>} [env]  the environment its process starts with, as the bridge starts it (agent-process.js
 *   `agentEnv`: Filament's own less what its upstream removes, its own variables over it); a name matches in any case on
 *   Windows, as the process reads it
 * @returns {{ own: OwnInstructions, folder: string | null } | null}
 */
export function agentOwnInstructions(u, env = {}) {
  if (u?.type === "cursor-sdk") return null;
  const own = currentAgent(u)?.ownInstructions;
  return own ? { own, folder: agentAccountFolder(u, env) } : null;
}

/** The profile folder the agent will read, including an override in its launch environment.
 * @param {Parameters<typeof agentLaunchEnv>[0]} u
 * @param {Record<string, unknown>} [env] */
export function agentAccountFolder(u, env = {}) {
  const name = agentHomeVar(u);
  if (!name) return null;
  const all = { ...env, ...agentLaunchEnv(u) };
  const key = process.platform === "win32" ? Object.keys(all).findLast((k) => k.toUpperCase() === name.toUpperCase()) : name;
  const set = key ? all[key] : null;
  return typeof set === "string" && set.trim() ? set.trim() : null;
}
/**
 * An ACP upstream's names for the common modes (agent, plan, ask), read as each turn sets its mode: the catalogue's for
 * the agent it runs, under the upstream's own (`acp.modeAliases`, a person's). An upstream keeps what its catalogue
 * said only as it was made, so names the catalogue learns since (Grok Build 2.0's `default`) reach one made before.
 * @param {{ command?: string, modeAliases?: Record<string, string[]> } | null | undefined} acp
 * @returns {Record<string, string[]>}
 */
export function agentModeAliases(acp) {
  // A command named: none is no agent of the catalogue's (agentKey would read it as Cursor's `agent`).
  const command = typeof acp?.command === "string" && acp.command.trim() ? acp.command : null;
  const known = command ? KNOWN_AGENTS.find((a) => a.id === agentKey({ type: "acp", acp: { command } })) : null;
  return { ...(known?.modeAliases || {}), ...(acp?.modeAliases || {}) };
}

/**
 * An upstream's agent's own tool for a question to the person (`ownAsk`), or null where the catalogue names none: no
 * probe saw one, and Cursor's SDK route is not its CLI. By the name its model reads it by, where the version its program
 * declared at its last start names its tools otherwise (`declared`, acp/profile.js `toolNames`: Grok Build 2.0's
 * AskQuestion).
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 * @param {{ toolNames?: Readonly<Record<string, string>> | null } | null} [declared]
 * @returns {string | null}
 */
export function agentOwnAsk(u, declared = null) {
  if (u?.type === "cursor-sdk") return null;
  const ask = currentAgent(u)?.ownAsk || null;
  return ask ? (declared?.toolNames?.[ask] ?? ask) : null;
}
/** @param {{ type?: string, acp?: { command?: string } }} u @param {{ rawMessages?: boolean }} [profile] */
export function agentTemporarySession(u, profile) {
  return u.type === "codex" || (u.type === "acp" && (profile?.rawMessages ?? (agentKey(u) === "claude-code")));
}
/**
 * An upstream's agent's own kind of lasting output that only its own app shows (`ownArtifacts`), or null where the
 * catalogue names none. Never Cursor's SDK route, which is not its CLI.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 * @returns {OwnArtifacts | null}
 */
export function agentOwnArtifacts(u) {
  if (u?.type === "cursor-sdk") return null;
  return currentAgent(u)?.ownArtifacts ?? null;
}
/**
 * The file of an agent's own lasting output among a call's paths (`ownArtifacts.files`, matched at a path's end, on
 * either slash), or null where none is one.
 * @param {OwnArtifacts} own @param {readonly unknown[]} paths @returns {string | null}
 */
export function ownArtifactIn(own, paths) {
  const tail = own.files.split("/").map((part) => part.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]+")).join("/");
  const at = new RegExp(`(^|/)${tail}$`, "i");
  for (const p of paths) if (typeof p === "string" && p && at.test(p.replace(/\\/g, "/"))) return p;
  return null;
}
/**
 * Whether Filament serves an upstream's main agent Filament's ask (`servedAsk`): its program has no question tool of
 * its own that reaches the person where Filament runs it, as the parity probe saw. Cursor's SDK route is served it too:
 * the SDK answers every question of Cursor's own in a local run itself, refused ("Interactive questions are not
 * supported in local SDK runs", read in @cursor/sdk 1.0.31), so its own goes off there (cursor-sdk.js `CURSOR_OWN_ASK`).
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 */
export function agentServedAsk(u) {
  if (u?.type === "cursor-sdk") return true;
  const known = currentAgent(u);
  return known?.servedAsk === true && !known.ownAsk;
}
/**
 * An upstream's agent's own timer tool that stays beside Filament's come_back (`ownWakes`), or null where the catalogue
 * names none: Filament holds it back, or no probe saw one.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 * @returns {string | null}
 */
export function agentOwnWakes(u) {
  if (u?.type === "cursor-sdk") return null;
  return currentAgent(u)?.ownWakes || null;
}
/**
 * What an upstream's agent's own prompt tells its model of the session (`ownContext`), each false where the catalogue
 * says none: no probe saw it, and Cursor's SDK route is not its CLI.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 * @returns {{ care: boolean, environment: boolean, dateChange: boolean }}
 */
export function agentOwnContext(u) {
  const own = u?.type === "cursor-sdk" ? null : currentAgent(u)?.ownContext;
  return { care: own?.care === true, environment: own?.environment === true, dateChange: own?.dateChange === true };
}
/**
 * Whether an upstream's agent's own Edit and Write drop the blanks that end each line of what they write
 * (`ownEditTrims`): false where the catalogue says nothing of it.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 */
export function agentOwnEditTrims(u) {
  return currentAgent(u)?.ownEditTrims === true;
}
/**
 * Whether an upstream's agent reads its tools as they stand when its session opens again (`toolsAnew`): false where the
 * catalogue says nothing of it — it keeps those it first read — and for Cursor's SDK route, which no probe measured.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 */
export function agentToolsAnew(u) {
  return u?.type !== "cursor-sdk" && currentAgent(u)?.toolsAnew === true;
}
/**
 * The environment an upstream's agent starts with: its own variables, and its account's folder as the variable its CLI
 * reads (HarnessV3-ACP AC3-7) — the folder wins over a variable of the same name — with what such an account also
 * starts with (`folderEnv`).
 * @param {{ type?: string, acp?: { command?: string, env?: Record<string, unknown>, home?: string } } | null | undefined} u
 * @returns {Record<string, unknown>}
 */
export function agentLaunchEnv(u) {
  const home = String(u?.acp?.home || "").trim();
  const name = home ? agentHomeVar(u) : null;
  return { ...(u?.acp?.env || {}), ...folderVars(u), ...(name ? { [name]: home } : {}) };
}
/**
 * How an agent keeps its accounts (HarnessV3-ACP AC3-7): `folder` — an added account has a folder of its own, read
 * through the variable its CLI reads; `key` — Cursor's SDK route, whose account is its key; null — it keeps one login
 * on a computer.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u
 * @returns {"folder" | "key" | null}
 */
export function accountStyle(u) {
  if (u?.type === "cursor-sdk") return "key";
  return agentHomeVar(u) ? "folder" : null;
}
/**
 * The id of an account added beside an agent's upstream (HarnessV3-ACP AC3-7): the agent's, then the account's name
 * (`claude-code-work`); Cursor's SDK route keeps its own (`cursor-sdk-work`), apart from Cursor's retired CLI.
 * @param {{ type?: string, acp?: { command?: string } } | null | undefined} u @param {string} slug
 */
export function accountId(u, slug) {
  return `${u?.type === "cursor-sdk" ? "cursor-sdk" : agentKey(u)}-${slug}`;
}
/**
 * The catalogue's command that signs an agent in, as a program to run (HarnessV3-ACP AC3-7), named by its agent: an
 * ACP agent's configured program where it is the same one (a full path stays), else the catalogue's (Claude Code's
 * `claude`, beside its adapter); Codex's configured program, with the options before its `app-server` kept. With the
 * account's folder. Null where the catalogue names none.
 * @param {{ id?: string, name?: string, type?: string, acp?: { command?: string, args?: string[], env?: Record<string, unknown>, home?: string } } | null | undefined} u
 * @returns {{ name: string, command: string, args: string[], env: Record<string, unknown> } | null}
 */
export function catalogueSignIn(u) {
  const known = KNOWN_AGENTS.find((a) => a.id === agentKey(u));
  // An account with a folder of its own signs in its own way where the agent has one (`folderSignIn`: Antigravity's).
  const folder = String(u?.acp?.home || "").trim() ? currentAgent(u)?.folderSignIn : null;
  const cmd = folder || known?.signIn;
  if (!known || !cmd) return null;
  if (u?.type === "codex") {
    const args = Array.isArray(u.acp?.args) ? u.acp.args : [];
    const at = args.indexOf("app-server");
    return { name: agentName(u), command: u.acp?.command || cmd[0], args: [...(at >= 0 ? args.slice(0, at) : args), ...cmd.slice(1)], env: agentLaunchEnv(u) };
  }
  return { name: agentName(u), command: cmd[0] === known.command ? u?.acp?.command || cmd[0] : cmd[0], args: [...cmd.slice(1), ...homeArgs(u)], env: agentLaunchEnv(u) };
}
/**
 * The agent's own ways to sign in that an account can't take (`folderPages`): for one with a folder of its own, those
 * that open a page on this computer — Antigravity's refuse, saying it runs over SSH, while its key and Agent Platform
 * ways work. None for any other account.
 * @param {{ type?: string, acp?: { command?: string, home?: string } } | null | undefined} u
 * @returns {string[]}
 */
export const pagesRefused = (u) => (String(u?.acp?.home || "").trim() ? [...(currentAgent(u)?.folderPages || [])] : []);
/**
 * The account's folder as its program takes it on its command line (`homeArg`), where it reads no variable for it;
 * none for an account with no folder, and for any other agent.
 * @param {{ type?: string, acp?: { command?: string, home?: string } } | null | undefined} u
 * @returns {string[]}
 */
function homeArgs(u) {
  const home = String(u?.acp?.home || "").trim();
  const opt = home ? currentAgent(u)?.homeArg : null;
  return opt ? [opt, home] : [];
}
/**
 * A command as a line to copy into a terminal on `platform` (HarnessV3-ACP AC3-7), its variables set for it alone:
 * PowerShell's way on Windows (set before, removed after), a POSIX shell's elsewhere.
 * @param {string[]} argv @param {Record<string, string>} vars @param {string} platform  `process.platform`
 * @returns {string}
 */
export function commandLine(argv, vars, platform) {
  const win = platform === "win32";
  /** @param {string} s */
  const quoted = (s) => (win ? `'${s.replace(/'/g, "''")}'` : `'${s.replace(/'/g, "'\\''")}'`);
  /** @param {string} s */
  const q = (s) => (/^[\w@%+=:,./\\-]+$/.test(s) ? s : quoted(s));
  const words = argv.map(q);
  // PowerShell runs a quoted program only through its call operator.
  const cmd = `${win && words[0] !== argv[0] ? "& " : ""}${words.join(" ")}`;
  const names = Object.keys(vars);
  if (!names.length) return cmd;
  if (!win) return `${names.map((n) => `${n}=${q(vars[n])}`).join(" ")} ${cmd}`;
  // PowerShell assigns a quoted value as a string; a bare `C:\path` would be run as a command.
  return `${names.map((n) => `$env:${n}=${quoted(vars[n])}; `).join("")}${cmd}; ${names.map((n) => `Remove-Item Env:${n}`).join("; ")}`;
}
/**
 * The line that signs an upstream's agent in from a terminal on `platform` (HarnessV3-ACP AC3-7): the program its
 * sign-in runs (`catalogueSignIn`), with the account's folder set for it. Null for an agent the catalogue names none
 * for, and for Cursor's SDK route, whose account is its key.
 * @param {{ type?: string, acp?: { command?: string, args?: string[], home?: string } } | null | undefined} u
 * @param {string} platform
 * @returns {string | null}
 */
export function signInLine(u, platform) {
  if (u?.type === "cursor-sdk") return null;
  const own = catalogueSignIn(u);
  if (!own) return null;
  return commandLine([own.command, ...own.args], lineVars(u), platform);
}
/**
 * What a line to copy sets, so it runs as the account's terminal does: what Filament starts the agent's program with
 * whatever the account (`ownEnv`: agy's updater off), and for an account with a folder of its own, its folder as the
 * variable its CLI reads and what such an account also starts with (`folderEnv`: agy keeps the sign-in in that folder
 * only so) — the catalogue's alone, never the person's own variables.
 * @param {{ type?: string, acp?: { command?: string, home?: string } } | null | undefined} u
 * @returns {Record<string, string>}
 */
export function lineVars(u) {
  const home = String(u?.acp?.home || "").trim();
  const name = home ? agentHomeVar(u) : null;
  return { ...(currentAgent(u)?.ownEnv || {}), ...folderVars(u), ...(name ? { [name]: home } : {}) };
}
/**
 * Whether an agent can switch its built-in tools off and work with Filament's hands (`acp.clientBridge` native): its
 * upstream says so (`acp.nativeTools`), or the catalogue's agent it runs does (Claude Code).
 * @param {any} acp  the upstream's `acp` @param {{ id?: string } | null | undefined} upstream
 */
export const nativeCapable = (acp, upstream) =>
  acp?.nativeTools === true || !!KNOWN_AGENTS.find((a) => a.command === (acp?.command || "agent") || a.id === upstream?.id)?.nativeTools;
/**
 * An agent upstream's name in a sentence: its own, without the catalogue's "(agent via ACP)".
 * @param {{ id?: string, name?: string } | null | undefined} u
 */
export function agentTitle(u) {
  return String(u?.name || u?.id || "The agent").replace(/\s*\(agent via ACP\)$/, "");
}
/**
 * The agent an upstream runs, by its name alone (HarnessV3-ACP AC3-7): "Claude Code" for its Default account and for
 * "Claude Code · Work" alike.
 * @param {{ id?: string, name?: string } | null | undefined} u
 */
export function agentName(u) {
  return agentTitle(u).replace(/ · .*$/, "");
}
/**
 * Where an agent nobody signed in to is signed in (HarnessV3-ACP AC3-7): the harness's Settings → Coding agents, or
 * the account's own line in a terminal.
 * @param {{ type?: string, acp?: { command?: string, home?: string } } | null | undefined} u @param {string} platform
 */
export function signInAdvice(u, platform) {
  const line = signInLine(u, platform);
  return `Sign in under Settings → Coding agents in Filament's harness${line ? `, or run \`${line}\` in a terminal` : ""}`;
}
// The arguments an ACP agent is started with: its own, none where it names none (adapters such as claude-agent-acp take
// no arguments and reject unknown ones). An account's folder follows where its program takes it on its command line
// (`homeArg`: Antigravity's `--gemini-dir`), never kept in its arguments: an account added copies them, and an update
// replaces them.
/** @param {{ command?: string, args?: string[], home?: string }} [acp] */
export function agentArgs(acp = {}) {
  const own = Array.isArray(acp.args) ? acp.args : [];
  const folder = homeArgs({ acp });
  return folder.length ? [...own, ...folder] : own;
}

// Known Qoder model ids (the live list from the account is preferred; this is the fallback for the picker).
export const QODER_MODELS = [
  ["ultimate", "Ultimate"],
  ["auto", "Auto"],
  ["performance", "Performance"],
  ["efficient", "Efficient"],
  ["lite", "Lite"],
  ["qmodel_38max", "Qwen3.8-Max"],
  ["qmodel_latest", "Qwen3.7-Max"],
  ["qmodel", "Qwen3.7-Plus"],
  ["qfmodel", "Qwen3.8-Flash"],
  ["kmodel_latest", "Kimi-K3"],
  ["kmodel", "Kimi-K2.7-Code"],
  ["gmodel", "GLM-5.3"],
  ["gfmodel", "GLM-5.3-Flash"],
  ["dmodel", "DeepSeek-V4-Pro"],
  ["dfmodel", "DeepSeek-V4-Flash"],
  ["mmodel", "MiniMax-M3"],
];
