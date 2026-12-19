---
name: filament-threads
description: Load it when you would start a thread, when a start was refused, or when the person asks how threads work. It covers Filament's threads, chats an agent starts with its `thread` tool, each linked to the chat that started it (its lead): the tool's fields and limits, where a thread works (a branch of its own, a folder it names, another machine), what the person is asked first and what is refused, letters between a thread and its lead, how threads show on the page (the left bar, the header's chip, the Threads pane, archiving, Detach from its lead), and `filament threads` at a terminal.
---

# Threads

A **thread** is a chat of its own that a chat's agent starts with its `thread` tool, linked to that chat, its
**lead**. It stands under its lead in the left bar; the person opens, reads and writes in it as in any chat, and the
two agents write each other letters. Filament's own agent and every coding agent (Claude Code, Codex, Cursor, Grok
Build, Qoder, Antigravity…) start one the same way, through Filament's tool.

## In seven lines

1. **Thread or sub-agent**: a sub-agent (`agent`) for a bounded job that ends in one answer: a review, a search, one
   build step. A thread for a workstream: work that needs its own sub-agents, the chat's full permissions, its own
   model, many steps, or the person's attention along the way. One an orchestrator leads, or one run as an agent of
   the person's: `as` (skills **filament-orchestrators**, **filament-agents**).
2. Its first message is your `brief`: who leads, what it does, what it sends back and when. It sees nothing else of
   this chat, and its agent is told the brief is not the person's words.
3. In this chat's folder it works on a branch of its own: what is not committed here is not there. A copy sent to
   another machine carries what is not committed too, and what it changes there comes back as its branch here.
4. Nothing comes back by itself: it writes you a letter, or `notify` brings its first finished reply.
5. Write it with the `envelope` tool, `to` its id (the tool's answer gives it); it writes you the same way.
6. Only as many as you can keep track of, each with its own files and branch.
7. A refused start says why: do the work here, or say in your reply which thread you would start and why.

## The `thread` tool

| Field | What it takes |
| --- | --- |
| `action` | read `guide` once before starting a thread, or use `filament tool-guide thread` offline. Omit for a start (`run`). |
| `brief` (required to start) | its first message with the role, task, lead and what to send back when |
| `title` | its name in the left bar; left out, the brief's first line |
| `as` | the agent it runs as, by its tag: an orchestrator (`orchestrator`, `bughunter`, or one of the person's), which leads its own workers in the thread, or one of the person's worker agents, which runs it as a Custom agent (its words and skills, in this chat's mode, whatever its card's level); `model` and `effort` then pick its backing model, else its card's models. Left out, a standard agent (a `model` naming an orchestrator starts it as one too; a plugin's agent runs once copied) |
| `model`, `provider` | the model it runs on, as you would say it, and who serves it where several do; never a coding agent's mode in the name. Left out: this chat's model as it runs it, served as it is served; a model named alone runs at this chat's provider first, where that serves it |
| `effort` | `model` (its model's own), `low`, `medium`, `high`, `xhigh` or `max`: the highest its model takes at or below it. Left out: this chat's effort, as a sub-agent inherits it |
| `folder` | the whole path of the folder it works in (below) |
| `notify` | `true`: its first finished reply comes back to you as a letter |
| `machine` | another machine paired for Filament's agents, by its name or id: the thread runs there (below). Offered in your own chat whether or not one is paired; with none, a call that names one is refused in words that say how to pair one |

Limits: 2 levels deep, a brief of 20,000 characters, a title of 120; no limit on how many threads you start.

- **Depth**: a thread may start threads of its own; a thread of a thread starts none (its **Threads** switch starts
  off, and a start from it is refused even with the switch on): ask your lead for one by letter.

## Where it works, and what the person is asked

- **This chat's folder** (no `folder`): a git worktree beside it, on `thread/<its title>` (the next free name where
  taken, `-2`, `-3`; a title with no letters a branch takes, by when it starts: `thread/1201-0905`), made from the
  folder's last commit, the project's worktree template copied in. Its branch stays when it is done, to merge.
- It **shares this chat's folder** where it may only read, where `folder` names this chat's own (to share its files),
  or where no worktree can be: no git repository or no commit yet, a folder beside it outside `agentLoop.roots`, a
  subfolder the last commit lacks. The answer says which. Where git itself fails, the start is refused in words.
- **Another folder** is judged as a write there would be. One no project holds yet asks the person first even where
  that write would run unasked, Full access aside; a yes makes it a project (and the folder, where it is missing).
  Another project's folder asks where that write would ask. Where this chat's mode or rules refuse that write (Read
  only, a deny rule), the start is refused, nobody asked; so is a folder outside where chats may work.
- It **asks as this chat does**: its permission mode, rules, second look, folders and the commands the person denied.
  A tool switched off for this chat is off in it; memory learns and indexes in it as here.

## Refused, and why

Refused in words before the person is asked, where no answer of theirs would let it start:

- *Not run: the person switched the thread tool off for this chat.* Its **Threads** switch (`thread` in
  `loop.tools`) is the person's.
- The 5 starts since the person last wrote are used: wait for their word.
- A thread of a thread, a sub-agent, a routine's run, another machine's agents' chat and a thread's
  stand-in for its chat on another machine start none.
- A model that cannot run now, one named with its coding agent's mode or whose route sets one, a `provider` with no
  `model`, an `effort` the list lacks.
- A thread whose model fails at once is taken back, its worktree and branch with it. One whose brief is refused after
  the tool answered is taken back too, and you get a letter saying why. Either takes back what its start made: the
  project made for its folder, where no other chat is in it, and the folders it created, while empty.

## A thread on another machine

`machine` starts it on a machine paired for Filament's agents (the `agent` tool's `list_machines: true` lists them)
that lets this machine's **Agents** in (skill **filament-machines**):

- **Its model**: the one named, else this chat's, where it answers there; never another picked quietly. A `provider`
  is refused with `machine`: `list_models` with `machine` lists the models that answer there.
- **Its mode**: this chat's, as far as that machine lets this one's agents (Full access runs unasked only where
  **Without asking** or **Full control** is on there). This chat's rules that refuse or ask, refused commands, second
  look, tools switched off, learning and indexing off go with it; allow rules and added folders stay here, as that
  machine judges its own, and the answer says how many.
- **Its folder**: a copy of this chat's folder sent there, or `folder` names one there. A copy carries the files
  of the repository or selected workspace, including local edits. Before a project's first copy to a machine the
  person is asked on the turn's card (*Send a copy of … to … for the thread … to work in? N files, … as a bundle.*),
  with the folders and any files left out. Review the selection before sending.
- **A workspace** uses the same free branch name in each selected repository. Keep the thread's edits in those
  folders. Run `filament threads back <thread>` to see the returned commit for each. Filament checks every branch
  first. Switch away from a checked-out thread branch before retrying. If Git interrupts a return partway through,
  Filament retries from the last commit brought back in each repository. Review and merge each branch separately.
- **Its work comes back as a branch here**, `thread/<its title>` in this chat's repository (the start's answer names
  it), made from this folder as the copy went. As each of its turns there ends and it rests, what it changed in its
  copy, committed or not, comes back as one commit on that branch: never into this chat's folder, its index or HEAD.
  Merge it once you have looked at it. Where it did not come, you get a letter, *<title>: its work did not come back*
  (why: too big, its copy gone there, the branch gone or checked out), asked again as its next turn ends; files left
  with conflict markers or kept off the branch: *<title>: its work came back, some of it apart*. In a folder named
  there, or where that machine sends nothing back, what it changes stays there: brief it to commit on a branch of its
  own and push it.
- **Here** it is a stand-in under its lead that runs no turn: a message to it is refused (*this thread runs on
  <machine>: write in it there, or send it a letter with the envelope tool*). The person writes in it on that machine,
  where it is a chat of this machine's agents.
- **Letters** go both ways as with any thread. Yours goes at once while that machine answers; else Filament holds it,
  100 at most, and sends them in order as it answers again (the envelope's answer says which). Its letters arrive
  fenced as that machine's words. Your chat waits on it as on a thread here.
- **Out of reach**: a machine that does not answer is asked again, up to every 30 seconds, and nothing is lost. A
  pairing revoked or run out there ends it, and the lead gets a letter, *<title>: out of reach*. A letter that machine
  refuses goes no more: *<title>: a letter not taken*. A start whose answer never came (that machine cut off, or this
  Filament stopped meanwhile) leaves no chat running there: Filament archives what its start's key made there, as that
  machine answers, after a restart too.
- **Archived here, archived there**: archiving the stand-in (alone, or with its lead's Archive all) archives its chat
  there, its running turn stopped; brought back here, it comes back there and is followed again, held letters going.
  Deleting the stand-in archives its chat there, which that machine keeps; its branch here stays. **Detach from its
  lead** ends letters both ways and archives its chat there, as deleting the lead does for each of its threads on
  another machine. While that machine does not answer, each waits and goes as it answers, after a restart too; one it
  never will (it says its chat there is gone, or this machine was revoked or forgotten) is dropped and logged.
- **On its own machine** it reads *Thread of <lead> on <machine>*: its row, its header's chip, its brief and its
  letters name its lead there, never as a chat of that machine's; in the desktop app the person's press on the lead's
  name opens it here. A rule this chat keeps it to reads *Kept by its lead on <machine>* there, with no Forget; a chat
  holding a rule pattern past 1,000 characters starts no thread on another machine, saying so.

## Letters with the lead

- `envelope` with `to: "<the thread's id>"`, `subject`, `text`, and `reply: true` where you want an answer; the
  thread writes `to` its lead's id, which its brief names. No tag needed. A thread whose lead is on another machine
  may write `to: "lead"`, and must where a chat on its own machine holds its lead's id too: that id then names
  neither. There is no limit on the number of letters. They can be up to 20,000 characters each.
- With `notify`, its first finished reply comes as a letter once its first turn ends, never a question it stops on;
  a longer one as its beginning. Filament still owes it after a restart and also reports a failed start.
- Resting while threads it started are at work or ask, the lead's last line says *Waiting for 2 threads. It continues
  when one of them writes.*; a letter wakes it, open in that wake's own message, and so does one it left sealed as its
  turn ended: handle it then, even after a pause you were asked for (limits on what you may do still hold). The
  person's Stop ends the wait.

## On the page

- **The left bar**: a thread stands a step under its lead, folded into the lead's row until its chevron opens it; a
  thread of a thread a second step in, never deeper. Those finished and seen fold into one line, *12 finished*.
- **Inside it** the header says *Thread*; its model and account are under its box, as in any chat. The brief's card
  says when it came, how it asks (*Edit, same as its lead*), its branch and *Writes to the lead by letter*; its box says
  the person's words count before the brief. The header's chip (*Thread of …*, *2 threads*) opens the linked chats.
  In the lead, the call's row names the thread and its branch.
- **Letters in both transcripts**: each letter is a card (*From Owner gate · 12 min ago*, *To the lead*), six lines
  until **Show all**, in the work of the turn it went in, right after the step running then, so what the agent does
  after it comes below it, and folded with that work once the turn is over; one that came between turns stands after
  the turn before it. Filament keeps a letter's first 2,000 characters for its card, which memory never reads (where
  they cannot be opened: *Its words could not be read here.*); deleting either chat takes its letters.
- **In the lead**, the threads a turn started have a card at the step that started them (*Started 3 threads with this
  chat's permissions: Edit*). Its **Threads** pane (the header's button, or the Agents tab's line, while it has
  threads; an orange dot while one needs the person): a card per thread, Needs you, then Working, then Done; its branch
  (*merged*), a permission's **Allow once** / **Deny** in place, or its last letter; **Archive** on a done one with
  nothing to merge. In a thread, its newest letter to its lead is its card's letter.
- **Archiving the lead asks**: **Archive all** (its threads and theirs) or **Only this chat**, which leaves them under
  the nearest chat above that is not archived. An archived thread's worktree is put away and its branch kept, never
  one with uncommitted or untracked files, a locked one or one another chat works in; brought back, its folder is
  made again on its branch. A lead brought back brings back the threads **Archive all** archived with it, and the
  page says how many ("Ship remote access v2 and its 2 threads are back"); a thread archived on its own stays
  archived. A folder git does not make again (its branch deleted) is said with its branch and git's words: the
  thread is back all the same, and its next message tries again.
- **The person makes threads too.** A chat's menu › **New child thread…** makes an empty thread of it, in its own
  folder (its branch or worktree, never one of its own), on its model; the person writes its first message.
  *Tell <chat> it started* (off by default) tells the lead's agent, with the thread's id. Dragging a chat onto another
  in the left bar makes it that chat's thread; one of another project moves there first (Move to project's preview).
  A drop past 2 levels, onto its own thread, or of a chat of another machine's is refused, its row saying why. The
  thread's agent is told its lead's id with its next message.
- **Detach from its lead** (the thread's menu) makes it a chat of its own: letters stop, *Thread of …* goes, and
  it keeps its folder and branch.
- **A thread on another machine** shows under its lead as any thread. Its Threads pane card says *On <machine>* (and
  why where it does not answer or is out of reach), its state there (Needs you, Working — its brief on its way
  too —, Done, Away, Out of reach, Archived), its branch here, **Bring back** where it rests with a branch (what
  came, or why not, on the card until its next turn there), **Open on <machine>** (the desktop app's, from any
  machine's page in it), and **Archive** where it rests, is out of reach or is archived there with nothing come onto
  its branch, never while its machine is away; its questions are answered there. Its row in the left bar says
  *On <machine>*, a wide bar's second line its branch and its state there; in Now, at work there it stands under
  Working with its lead, and asking there its chat on that machine stays in Needs you with its answer cards. Its own
  page here takes no words and Ctrl+K offers it no settings: its bar says where it runs, with Open on and Bring back.

### Watch through the starter

On a device paired with the machine that started a remote thread, choose **Watch** on its card or stand-in.
**Request view** asks the owner of the machine running it to allow this device to read the thread for 15 minutes.
The owner can respond in **Settings › Remote access › Thread views**. Pending requests expire after five minutes.
The page shows messages, replies and activity. **Older** reads an earlier page. Reconnecting reads the page again.
To reply or answer a question, use **Open directly** with a separate direct pairing that permits it.

## From a terminal

| Ask | Command | Changes nothing? |
| --- | --- | --- |
| A chat's lead and threads: each one's state, machine, branch, archived | `filament threads <chat>` (`--json`) | yes |
| The letters between a chat and its threads and lead | `filament threads letters <chat>` | yes (asked first: a chat's letters are its words) |
| A thread started as the chat's agent starts one | `filament threads start <chat> --brief <words>`, with `--title`, `--as <orchestrator or agent>`, `--model`, `--provider`, `--effort`, `--folder`, `--on-machine <name>`, `--notify` | no |
| An empty thread of a chat, its first message yours | `filament threads new <chat>`, with `--title`, `--tell` (its lead's agent told) | no |
| A thread archived, brought back, detached; a chat made a thread of another | `filament chats archive <id> [--threads]`, `chats unarchive <id>`, `chats detach <id>`, `chats attach <id> --to <lead>` (another project's: `chats move <id> --project <p> --lead <lead>`) | no |
| What a thread on another machine changed, onto its branch here now | `filament threads back <thread>` | no |
| Ask to watch through the starter, from a CLI paired with it | `filament threads request-view <stand-in> --machine <starter>` | no |
| Read one approved page with that same pairing | `filament threads view <stand-in> --machine <starter> [--before <turn>]` | yes |
| Review requests and active views as the host owner | `filament threads views` | yes |
| Grant 15 minutes or deny or end access on the host | `filament threads allow-view <id>` or `filament threads end-view <id>` (approve in Settings while the desktop app runs) | no |

`threads start` is held to the tool's checks. No turn runs to ask the person, so their yes comes on the command line:
`--yes` for a folder the chat's mode and rules would ask about (one they refuse stays refused), `--copy` for a
project's first copy to another machine. While the desktop app runs on this computer, each goes on the person's
press alone, and a command that gives either is refused: ask for the thread in the chat, whose card asks them, or
start it from a device paired with full control. `--on-machine` is the tool's `machine` (`--machine` names the
Filament a command talks to). It ends with exit 0 once started, 2 where it waits on `--yes` or `--copy` (it says
what it would be, nothing started) or a flag is wrong, 1 where it is refused (the refusal's words); never 5, so a script does not wait on it as on a busy chat. The chat's agent is told of
a thread started so once, as Filament's word with its next turn (at its next step where one runs): its id, where it
runs and how to write it.
`threads back` waits for that machine, 65 minutes at most, and says what came onto the branch (conflict markers, files
kept off it) or that nothing new came; exit 2 for a chat that is no thread on another machine, 1 where it keeps no
branch here or its machine refuses until its next turn ends, 5 where it was cut short (asked again later), still comes
back past its wait or waits behind a bring back under way.
Your shell runs `threads <chat>` without asking; `threads letters`, `threads back` and a start are judged as any
command it runs. A letter is written by a chat's agent, with its envelope tool.
