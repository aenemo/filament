---
name: filament-agents
description: Load it when the person asks to run agents side by side, to make or change a saved agent, to plan work as tasks, or why a sub-agent acted as it did. It covers Filament's agents beside the main one: builder and reviewer sub-agents, saved agents and their cards (made, edited, copied and put back step by step in Library › Agents), a chat run as one of them (the model picker's Custom tab), the Agents tab, worktrees and applying their changes, models and effort for them, the card that asks before a builder starts (Parallelize tasks), envelopes and letters, and the task graph with its checklist, checks, checkpoints and notes. Orchestrators, workflows and threads have their own skills in filament-orchestrators, filament-workflows and filament-threads.
---

# Agents beside the main one, and the plan

## In seven lines

1. A chat has one **main agent** (the one that answers). Beside it run **sub-agents**: a **builder** (changes files,
   in its own copy) or a **reviewer** (only reads), launched with the `agent` tool, and **saved agents** (cards).
2. A sub-agent sees nothing of the chat unless `context` says so: brief it whole.
3. A builder's change waits in its worktree until `apply_changes` (or the person's **Apply**) brings it in.
4. With **Parallelize tasks** off (Settings › Experimental, `experimental.parallelizeTasks`), a launch that changes
   files waits on a card the person answers; reviewers are never held.
5. Work of more than one step is planned: short steps on the **checklist**, branching or long work on the **task
   graph** (`tasks`).
6. Never ask a running agent to stop by a letter: stop it with `agent_id` and `stop: true`.
7. The person makes saved agents in Library › **Agents** › **New agent…**; this chat's overrides (who may be
   used, what each runs on) are the Agents tab's gear.

## Sub-agents: the `agent` tool

Workers stay out of personal Codex Recents by default. Check `filament chats workers <id> --json`.
See **filament-coding-agents** for a separate profile or another model. Share only on explicit request.

| Field | What it does |
| --- | --- |
| `description` (required), `prompt` | a few words for the person; the whole task |
| `subagent_type` | `builder` (the default) or `reviewer`, or a card's tag |
| `saved_agent` | a saved agent the person's newest message names |
| `model`, `provider`, `effort` | only where the person asks; `list_models: true` lists them (`effort`: model, low … max) |
| `run_in_background` | true: the report comes as a message or a sealed envelope; `wait` waits for it |
| `agent_id` with `prompt` / `stop` / `apply_changes` / `mark_applied` / `sync` | follow up, stop, apply its change, mark it applied, bring this folder into its copy |
| `check` | optional 1-5 verification commands run in an editing sub-agent's worktree after it reports (auto-bounces up to twice on failure) |
| `reason` | with `apply_changes`, why a change whose `check` failed goes in anyway |
| `overlap` | where its change overlaps edits here: `markers`, `mine`, `send_back` |
| `context` | `none` (the default), `folded`, `window`, `fork` (a live copy; the loop only) |
| `changes` | hand it a patch: `running`, `turn`, `uncommitted`, `since:<ref>` |
| `attach` | up to 8 files or pictures |
| `machine`, `cwd`, `list_machines` | another machine (skill **filament-machines**) |

- A `changes` patch holds back what holds a secret: a secret's file by its name or folder
  (`.env`, a key, credentials), or one whose first lines hold a private key, named with why, none of its lines.
- A coding agent's `agent` tool waits by default (`run_in_background` false), takes no `fork`, and has `task` to tie
  a launch to a graph task.
- **Its copy** is a detached git worktree under `.git/filament-worktrees`. Without a commit it uses the chat's
  folder. Filament keeps four unused copies for follow-ups. See `subagents.worktree` (**Their own worktree for
  edits**) and `subagents.workspace` (auto, patch, worktree, folder). Loop file tools redirect to the copy.
  Commands get `FILAMENT_WORKTREE` and `FILAMENT_PROJECT`.
- Builders copy selected repositories with local edits. Prefix paths like `game/version.txt`. **Changes** opens
  individual files beyond the diff limit. **Apply** checks the set together. Review recovery paths before retrying.
  Commit separately in each repository. For remote copies and follow-ups see **filament-machines**.
- **May do** limits a card to reading, running in a disposable copy or editing in a copy for **Apply**.
  The chat's permission mode and the call can restrict it further.
- A sub-agent the main agent launched by itself never asks the person: a call that needs a yes is refused, and its
  report says what it would have run. One the person started (the Agents tab, `/subagent`) waits for the
  person's **Allow**, **Always allow** or **Deny**, the question in its thread and above the chat's box, for
  `loop.cardWait` at most (Settings › Permissions › **Cards wait for your answer**); then Filament says no and it goes
  on.
- A read-only sub-agent (the Reviewer, or May lowered to reading) changes nothing, and reads where the chat's mode lets
  the main agent read: Full access, anywhere; Edit automatically or Ask before changes, a read-only command outside the
  folder asks on its card where the person launched it, and where the agent did its report says what it would have
  run; Read-only, inside the folder.
- **Coding agents' own sub-agents** are off where the chat has Filament's `agent` tool:
  Claude Code's Agent and Task, Codex's multi-agent tools, Qoder's, Copilot CLI's `task`; Grok Build / Cursor's are
  refused at the call; Antigravity keeps its own and is asked in words to use Filament's. Sub-agents launch none
  of their own.
- **Models**: with none named, this chat's rows for that kind, else the chat's list (`subagents.pool`), else an
  orchestrator's where one leads the chat, else the card's, else the main agent's model. How many run at once is each model's **Agents at once** in
  Settings › Providers. A graph task runs on the main agent's model.
- Use `list_models` with the same `subagent_type` or `saved_agent`. Check its list and fixed effort.
  Use the requested account's full name or model path. Report exhausted credit before switching.
  In automatic chats, workers can inherit the answering plan account only while eligible. Paid approval stays with the chat. See **filament-proxy**.
- `wait` (`seconds`, at most 600) returns when a report lands or a message comes; if it times out while sub-agents are still running, its answer includes one-line live status for each running worker. A `sleep` while one works is refused.

## Saved agents

A saved agent is a **card**: tag, name, what it is good for, how it thinks, its skills, what it may do, its tools, its
models, what it sees. Four ship: **Product**, **End user**, **Builder**, **Reviewer**; Builder and Reviewer are also the `agent`
tool's `builder` and `reviewer`. Two orchestrators ship beside them: **Orchestrator** and **Bug Hunter**.

**Make one, step by step** (Library › **Agents** › **New agent…**; saving starts nothing):
1. **Tag**: what the person types after `@` (`@qa`, 24 characters at most). It stays once saved.
2. **Name** (40 characters), and **Good for**: one line on what to use it for (160). No other agent may have the
   name.
3. **How it thinks**: the paragraph it works by, up to 4,000 characters (what it looks for, what it reports, what it
   never does).
4. **Skills**: the Library's skills it carries wherever it runs, whoever starts it, as many as the person wants:
   **Add a skill**, then each **In full** (its whole text in its instructions from its start; a new one's start) or
   **On demand** (its name and what it is for, loaded with the skill tool when its work needs it; whole where it has
   no skill tool). One the Library no longer holds stays on the card, said *Not in your Library now* and left out
   where it runs, until **Take out**. A loop agent reads them in its system prompt, a coding agent in its
   instructions; a chat that runs another machine's agents without Full control gives none.
5. **May do**: **Read only: it changes nothing** (a new card's start), **Runs in its own copy, nothing kept**, or
   **Edits in its own copy, you apply**. A copy's card may list **Runs without asking**: one command a line (`npm
   test`), run unasked only in its own copy; never an install, a step that cannot be undone or a bare program name.
6. **Its tools**: Shell, The browser, Web, Your connectors, Visuals and artifacts, The Space, each on until switched
   off. A switch only takes a tool away; writing files is May do's. On a coding agent it holds for the agent's own
   shell and web calls too, each refused as the agent asks to make it, its session left as it is; a call it asks
   nobody about (Codex's hosted web search, the Cursor SDK's own web tools) only hears the card's words.
7. **Model**: up to six, *first* then each *then*, each at an effort (*The main agent's* until one is picked). None:
   *Same as the main agent, unless this chat sets its own*. A model that cannot run now is said under it; it saves
   anyway and the next runs meanwhile.
8. **Sees**: **Of the chat** (Nothing, Folded, Context window), **And the turn running now**,
   **And the code changes, as a patch**. A new card sees only what it is asked.
9. **Save**. The card's foot has its one tick, **Your agent may use it**: the main agent may then use it by itself.

**An orchestrator** (**New orchestrator…** beside New agent…; Orchestrator and Bug Hunter ship) takes the same
**Tag**, **Name**, **Good for**, **How it thinks**, **Skills** and **Its tools**; in place of May do, **Permissions** (it may change
files, or reads only); in place of Model, **Backing model**: the models it runs on in order, each at an effort (none:
the chat's current model); and **Workers**: **Default worker models**, **Per-worker model overrides**, **Worker agents
it may use** (the chat's default list, or specific ones) and **Run parallel file-editing workers**. It is picked in a
chat's model picker under **Orchestrators**, never asked by `@` nor launched as a worker (skill
**filament-orchestrators**).

**Edit** keeps the tag. A shipped card shows **Put back** for edits, **Show** and **Take Filament's** for
updates, and **Put back all**. **Make a copy** gives any card a new tag and lets you edit a plugin's agent.
**Delete** asks first and only removes your own cards.

**From a shell**, for the person: `filament library agents` lists the cards (whose each is, its models, whether your
agent uses it); `library agents show <tag>` gives one whole. `filament library agents add qa --name QA --good-for
"<one line>" --thinks "<paragraph>" --may read --models <first>,<then> --sees folded` makes one (`--from <tag>` copies
one); `library agents edit <tag>` takes the same flags, and `--put-back <fields>` or `--reset` a shipped one;
`--tools-off shell,browser,web,mcp,visuals,space`; `--skills release-checks,pr-review=demand` (each in full unless
`=demand`; `none` takes them all off); `--may-run "npm test"` (or a JSON list) is the person's press
while the desktop app runs, as on the page, and so is a copy of a card that runs commands unasked (`--may-run none`
there copies it with none). `library agents use <tag> on` is the card's tick **Your agent may use
it**, a press too; `library agents remove <tag> --yes` deletes one of the person's. `--json-stdin` takes the whole
card as JSON for what the flags leave out (each model's effort: `efforts`, `{"<model>": "high"}`). Say what the card
will be before making it, and use only the words and models the person wants; `filament models` lists the names.

**Ask one**:
- `@product …` at the start of a message goes to that agent alone, on the line over the box with its model and what it
  sees; several tags ask several, blind to each other. A tag later in the message is for the main agent to use, and is
  said when unused (*You named @reviewer; it was not used*).
- The main agent may use a card ticked **Your agent may use it** (Builder and Reviewer always), one ticked for this
  chat (the Agents tab's gear, or the Start board's row), or one the newest message names in plain words ("ask Product
  about this plan"). A card it asks by itself then says *The main agent asked*, with **Overrule**.
- **Models**, the first that is set: the start's pick, this chat's row for that agent (**Who runs on what**,
  `subagents.byCard`), this chat's list (**Agents run on**, `subagents.pool`), the orchestrator's where one leads the
  chat (its row for that agent, then its workers' models), the card's, the main agent's model.
  Pass all three when asked. In chat or after `filament chat --chat <id>`, use
  `/subagent provider="Claude Code · Work" model="Opus 5.5" effort=high Review the changes`.
- Codex worker **Speed** can **Follow chat** where supported, **Inherit** from Codex, or require
  **Standard** or **Fast**. Turn details show a fallback.

**Run a chat as one (Custom)**: the model picker's **Custom** tab lists the person's and the shipped agents (not a
plugin's). Picked, from the start or mid-chat, the chat's own agent runs as it (*Name · Backing* on the chip;
**Standard agent** leaves). Its words, then its skills, ride the turn's top, never the system prompt, and come again
after a compaction. It runs on the card's models, else the chat's. The chat's mode alone decides what it may change
(**May do** is a sub-agent's); its tool switches hold. `/set model.meta reviewer`, or `filament set model.meta
reviewer --chat <id>`. A thread runs as one too: `as`, in its starter's mode.

## The Agents tab

- **Agents tab** (Alt+3): *Needs you*, *Working*, *Done*, newest first; **List** or
  **Tiles** (every agent at work, a tile each: a press on it opens its thread; its foot has **Open beside** and
  **Stop**).
- **Its gear** (*Agents in this chat*, this chat's overrides): **Your agent may use** (a tick per agent), **Who runs on
  what** (each agent's model here, and where it comes from), **Agents run on** (this chat's
  list, models in order, each at an effort; **Use the default** clears it), **Reset all for this chat**, **Edit defaults
  in Library**. The Start board's Sub-agents card holds the same. The line under the list (*Run on this chat's list ·
  2 of 8*) shows the same seat and opens the gear.
- **New agent** (Alt+A): **Quick starts** **Catch me up**, **Review my last change**, **Try it in a copy**; or **Who** (a
  card per saved agent, the same pick as the box's @ chip), then the chips under the box: the model, the effort, **Sees** (nothing, folded, its context window,
  a live copy), **May** (a level up to its card's), **Answer** (stays with you, or goes to your agent when done) and
  **More** (your agent waits for it; your agent is told it began). **Enhance** turns rough words into a brief. Nothing
  starts before Send. `/btw <question>` asks a read-only fork of this chat with its model and effort. It uses no
  worker slot or fallback. **Ask** and `/subagent start=ask` still use the Reviewer.
- **A thread**: what the agent was shown, its calls and answers as they come; its box asks it more. Under an answer:
  **Send to main agent** (*Now*, *With my next message*), **Copy**; **Apply** brings an edit's change in; **Retry** on
  one that failed or was cut off. A question it has waits over its box with **Allow**, **Always allow**, **Deny**.
- **Delete, for cleanup**: right-click a row, **Delete thread…** or **Delete workflow…** (its
  worktree and branch stay); asks once, cannot be undone; something at work must be stopped first. A saved agent's
  card in the chat folds to one line; **Hide** takes it off the chat, and the chat menu's **Show N hidden agent cards**
  brings it back. It leaves by itself, once, when its answer reached your agent or its finished thread is opened.
- A session keeps its newest thirty threads through a restart, and every one whose change waits for **Apply**.
- **The card that asks** (Parallelize tasks off): it names each held launch, its model and where it works:
  **Accept**, **Always accept in this chat**, **One at a time** / **Keep it with the agent**; it starts by itself after
  60 s. With Parallelize tasks on, the agent starts independent graph tasks on sub-agents itself.

## Orchestrators

A chat or a thread run as an **orchestrator** plans, hands work to workers (sub-agents) and checks what they bring;
it is picked in the model picker's **Orchestrators** tab, on a backing model switched as any model is. Making one,
what it and its workers run on, Orchestrator and Bug Hunter, and what became of Teams: skill
**filament-orchestrators**.

## Envelopes and letters

- A result that lands while you work comes as one sealed line; the `envelope` tool opens them oldest first (`count`,
  `all`). What lands while you wait arrives opened. The chat's Context tab › Other agents' results: **Sealed** or
  **Whole** (`subagents.envelopes`).
- The sealed list is said again at each turn's start, after a compaction and at the turn's end, and in a long turn
  each 20 minutes one stays sealed with nothing said of it. Each sealed one, a thread's letter or a sub-agent's report,
  is a row of the Plan page's **Still open** card and of a done's *Also still open* until it is opened; it cannot be
  dismissed.
- **Letters** between chats: `to` (a chat the person tagged, one that wrote to you, a linked thread), `subject`,
  `text`, `reply: true`; an answer with `answer: "lt_…"`. A sub-agent writes `to: "lead"`; the main agent writes a
  running sub-agent by its `sa_…` id. At most 20 letters while the person is silent, 20,000 characters each.

## Threads

Use a sub-agent for a bounded job with one answer. Use the `thread` tool for a linked chat that needs its own
model, sub-agents, full chat permissions, many steps or the person's attention. For folders, machines, letters,
limits and `filament threads`, see **filament-threads**.

## Workflows

Saved agents and orchestrators in steps beside a chat; `/workflow <words>` has the agent draft one with the `flow` tool, and only
the person's **Start** runs it. Drafting, boxes and gates, Start beside or In place, driving one and saved workflows: skill
**filament-workflows**.

## The task graph and the checklist

- **Checklist** (`plan` in the loop, `checklist` for coding agents): `items` with `status` pending, doing, done,
  blocked. Each item is a task of the graph (p1, p2, …). While a task you added runs, a checklist is its steps.
- **Graph** (`tasks`): actions `add`, `start`, `pause`, `done`, `change`, `drop`, `close`, `show`, `keep`, `read`,
  `find`, `offer`, `parallel`. A task: `id`, `name`, `needs`, `writes` (files it changes), `acceptance` (done-when),
  `check` (1–5 commands Filament runs itself once you mark it done: red reopens it, fail-then-pass is **flaky**),
  `under` (a sub-task of a step), `thread` (a memory thread it finishes), `found_by` (a hunt's finding).
- `done` takes `summary`, and `evidence` where there is acceptance and no check; where none of yours is at work, its
  answer names *Next of yours*, the ready task nearest the work just ended. `pause` takes a `checkpoint`, handed
  back whole on `start`. `keep` saves notes and files behind a task (they survive compaction); `read` and `find`
  them. `offer` asks the person whether to plan first (Light, Standard, Deep, Just do it); `parallel` suggests ready,
  independent tasks for sub-agents on a card.
- The graph is always on, up to 400 tasks; the **Plan** tab draws it live, and `/graph` shows it as text, as its
  planner reads it. `/plan` runs a read-only
  turn that ends with **View the plan**, **Approve**, **Amend**. **Hunt for bugs** on a done task sends a reviewer.

## Common questions

- **"Make me an agent that reviews security on a strong model"**: the steps under *Make one*, each field said: a
  tag (`@security`), Good for, How it thinks, **Read only**, its models first to last.
- **"Run the Reviewer on another model in this chat only"**: the Agents tab's gear › **Who runs on what** › its chip.
- **"It didn't know what we discussed"**: a sub-agent sees only its brief unless `context` or its card says more.
- **"Where are its changes?"**: in its worktree until **Apply** or `apply_changes`.
- **"Why a card before a builder starts?"**: Parallelize tasks is off; **Accept**, or **Always accept in this chat**.
- **"How many at once?"**: each model's **Agents at once** in Settings › Providers.
- **"Why can't the agent ask Orchestrator?"**: an orchestrator leads a chat or a thread (the model picker's
  **Orchestrators** tab, or a thread's `as`); it is never a worker.
