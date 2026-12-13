---
name: filament-orchestrators
description: Load it when the person asks about orchestrators or teams, wants one made or changed, asks what its workers run on, or wants a thread or flow led by one. It covers orchestrators in Filament, a chat or thread run as one that plans, hands work to worker sub-agents and checks what they bring: the two that ship (Orchestrator, Bug Hunter), picking one in the model picker's Orchestrators tab, its backing model and effort switched mid-chat or mid-turn, what its workers run on, read-only orchestrators and parallel workers, making or editing one step by step in Library › Agents, a thread or a flow box led by one, and what became of Teams.
---

# Orchestrators

## In seven lines

1. An **orchestrator** is a card with words of its own (how it leads) that runs on a real model or coding agent, its
   **backing model**. It plans, hands work to **workers** (sub-agents it launches with the `agent` tool), and checks
   what they bring before it applies it.
2. Two ship: **Orchestrator** (changes files through its workers, parallel workers on) and **Bug Hunter** (reads only:
   finds bugs and checks claims, fixes nothing).
3. A chat picks one in the model picker's **Orchestrators** tab; the chip then reads *Orchestrator · Backing*. The
   setting is `model.meta`.
4. Picking a plain model while one leads switches only its backing model; **Standard agent** in the picker leaves it.
   Either may happen mid-chat or mid-turn, as when a model's limits run out.
5. Its words reach the agent in a standing block of Filament's context, never in its system prompt: picking or
   leaving one keeps the provider's cache, and takes effect from the chat's next turn.
6. A thread (`as` on the `thread` tool) or a workflow's box can be led by one.
7. Never one inside another: an orchestrator is never a worker, a backing model or a `@` tag.

## Pick one, switch it, leave it

- **The model picker** (the chip under the box): its **Orchestrators** tab lists the shipped ones and the person's; a
  search finds one by its name, or by its backing or worker models. The model pickers of Settings and the Library
  never list them. Its **Custom** tab, beside it, runs the chat as a worker agent instead, in the chat's mode (skill
  **filament-agents**); the same `model.meta` holds either, one at a time.
- **While one leads**, the picker's banner shows its name (a **Read-only** pill on one that only reads) and says
  *Picking a model below switches only the backing model*; **Workers…** opens this chat's worker models (the Agents
  tab's gear, **Who runs on what**), and **Standard agent** leaves the orchestrator on the same backing model.
- **Its backing model**: the chat's own model where the chat picked one; else the first of the orchestrator's
  **Backing model** list that can run now; with none listed, the chat's model. Its effort is the card's for that model, unless the chat set its own.
  Picked in the model picker, one whose **Backing model** list names models takes the chat onto that list (the chat's
  own model and, where the card names efforts, its effort let go); a plain model picked after it is the chat's own again.
- **Mid-turn**: a model or effort picked while a turn runs switches as any switch does (skill **filament-chats**): on
  the same engine at its next step, else the turn ends there and its next turn starts on the new one.
- **From the box**: `/set model.meta bughunter`, `/unset model.meta`. **From a shell**: `filament set model.meta
  orchestrator --chat <id>`, and `--unset` for its own agent again; while the desktop app runs, either is the person's
  press.
- **Refused**: a tag no card holds (a worker card's tag runs the chat as a Custom agent), and a read-only orchestrator
  while a worker that changes files is still running in the chat (stop it, or let it finish, first).
- A chat whose orchestrator was deleted reads *<tag> (not in Library)* and only reads, until it picks another or
  **Standard agent**.

## What it does in a turn

- Its block says its name and **Good for**, that it only reads (a read-only one), that it may run file-editing workers
  side by side (parallel on), its tools switched off, the worker agents it may ask by itself, then **How it thinks**,
  then its **Skills**: each **In full** whole, each **On demand** named, to load with the skill tool when the work
  needs it. The block goes at the turn's top, never in the system prompt, so picking or switching an orchestrator on
  the same model keeps the chat's prompt cache. A compaction that takes the block says it again right after, in the
  same turn, on Filament's loop and on a coding agent whose compaction Filament sees (else with its next message). The
  shipped words: plan on the task graph, give each worker a whole
  brief, run independent work in parallel, read each diff and real command output before `apply_changes`.
- **Skills are each card's own**: the orchestrator's go with it; each worker it launches carries its own card's skills,
  not the orchestrator's (attach those on the worker's card).
- **Reads only** (Bug Hunter, or **Permissions** set to read): Filament holds its own tools and every worker it
  launches to reading (they need no worktree); it neither applies nor follows up a writer launched before. A card
  changed or deleted mid-turn keeps that turn reading.
- **Run parallel file-editing workers** on: its editing workers start without the card that asks (Parallelize tasks);
  a chat's own `subagents.parallelize` (the Agents tab, the card's **Always accept in this chat**) is over it. One that
  only reads runs none, whatever the switch says: the switch rests until it may change files.
- **Worker agents it may use**: the saved worker agents it may launch by itself with `saved_agent`: the chat's list
  (**Your agent may use**), none, or the ones named.
- **Worker checks**: `check` on the `agent` tool, one to five commands run in a worker's copy as it reports; a red one
  goes back to the worker twice before the orchestrator hears (skill **filament-agents**).
- A task-graph task it gives a sub-agent runs on its workers' models (below).

## What its workers run on

The first that is set:
1. the launch's own `model` and `effort`;
2. this chat's row for that agent (**Who runs on what**, `subagents.byCard`);
3. this chat's list (**Agents run on**, `subagents.pool`);
4. the orchestrator's **Per-worker model overrides** for that agent;
5. its **Default worker models**;
6. the worker card's own models;
7. the backing model the orchestrator runs on now.

The Agents tab's gear says each worker's model and where it comes from. A chat changes its own rows mid-chat; a turn
running takes them at its next launch.

## Make one, step by step

Library › **Agents** › **New orchestrator…** (beside **New agent…**; saving starts nothing):
1. **Tag**: what chats, threads and workflows name it (24 characters, it stays once saved); **Name**, **Good for**.
2. **How it thinks**: how it leads, up to 4,000 characters.
3. **Skills**: the Library's skills it leads with, as many as the person wants, each **In full** or **On demand**
   (as a worker card's: skill **filament-agents**).
4. **Permissions**: it may change files, or reads only.
5. **Backing model**: the models it runs on, first choice first, each at an effort. None: the chat's current model.
6. **Default worker models**: first choice first, each at an effort, for a worker with no override.
7. **Per-worker model overrides**: a worker agent pinned to its own model and effort, or *Same as backing model*.
8. **Worker agents it may use**: the chat's default list, or specific ones.
9. **Run parallel file-editing workers**: a chat can override it.
10. **Its tools**: as a worker card's, each on until switched off.
11. **Save**.

**Change one**: its **Edit**. A shipped one is changed in place, all but its tag; each part changed shows **Put
back**, and **Put back all** (its **As it ships** row) puts all back. **Make a copy** opens the editor on one of your own; **Delete** takes one of
yours away after a sheet asks. Widening what it may ask by itself, or turning its parallel workers on, is the person's
press while the desktop app runs; so is ending the hold of one that only reads (its chats only read): letting it change
files, making it a worker agent, or, once it is deleted (its chats only read meanwhile), making another card under its
tag that does not only read.

**From a shell**: `filament library agents` lists the worker agents, then the orchestrators (what each may do, what it
and its workers run on, whether its workers run side by side); `library agents show orchestrator` gives one whole.
`filament library agents add lead --orchestrator --name Lead --good-for "<one line>" --thinks "<how it leads>" --may
edit --models <first>,<then> --workers-models <a>,<b> --ask none --parallel on` makes one (`--ask default` is the
chat's list, or name tags); `--skills <a>,<b>=demand` (`none` clears) its skills; `library agents edit <tag>` takes
the same flags, and a shipped one `--put-back workers` or `--reset`. `--json-stdin` takes what the flags leave out: `efforts`, and under `workers` its `efforts` and its
`byCard` (`{"workers": {"byCard": {"reviewer": [{"model": "<m>", "effort": "high"}]}}}`). `library agents use` is for worker agents only.

## Threads and workflows

- **A thread led by one**: the `thread` tool's `as` (`orchestrator`, `bughunter` or one of the person's); its `model`
  and `effort` then pick the backing. `filament threads start <chat> --brief <words> --as bughunter` does the same.
  A bug hunt on the side is a Bug Hunter thread whose brief names the range: it reports back by letter
  (skill **filament-threads**).
- **A workflow's orchestrator box** runs as a thread chat of the workflow, on its worktree (skill **filament-workflows**). An
  orchestrator a workflow box runs starts no workflow of its own.

## What became of Teams

- Teams, their switch in Settings › Experimental, the `team` tool, `/team`, a team's Brief and a lead's
  read-along are gone. Orchestrators do their work: the lead is the orchestrator, its workers sub-agents.
- At the update, a chat a team led runs as the orchestrator that took its place (Builders and the teams like it:
  Orchestrator; BugHunters and Verifier: Bug Hunter). A team the person made became an orchestrator of theirs under
  its key, its lead's words and its workers' models with it. A shipped team they changed: its models moved onto
  Orchestrator or Bug Hunter, and its changed words, members or check onto an orchestrator of theirs. The left bar's card **Teams became orchestrators** says what moved, with **Open** (Library › Agents).
- A team's own chat stays as a read-only "↳ name" link under the chat it worked for: readable, no new turns. A saved
  workflow's team box reads as the orchestrator that took its place.

## Common questions

- **"Plan on a strong model, build on cheap ones"**: an orchestrator whose **Backing model** is the strong one and
  whose **Default worker models** are the cheap ones; or, in one chat, **Workers…** in the picker.
- **"Its model ran out of limits mid-turn"**: pick another model in the picker: only the backing changes, the
  orchestrator stays.
- **"Why can't I ask @orchestrator?"**: an orchestrator leads a chat or a thread; it is never asked or launched as a
  worker.
- **"Why did its workers change nothing?"**: it reads only (Bug Hunter, or **Permissions** set to read).
- **"Where did my team go?"**: Library › **Agents** › **Orchestrators**, under its key.
