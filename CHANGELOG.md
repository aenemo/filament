# What's new in Filament

Each release, in plain words: what you can do now, what works better, and what was fixed. The newest comes first.
Every release's notes on GitHub start with its part of this page.

## 0.9.94

### New

- **Several repositories in one project.** Open the parent folder of, say, a client and a server as one project, even
  when only the child folders are Git repositories. In **Works in › Repositories…**, pick the ones a task needs, and
  the chat and its helpers each get isolated copies of all of them, made, synced, applied and archived together.
  Review changes by repository in **Changes**, or use `filament repositories` from the command line.
- **Move a chat to another project.** Choose **Move to project…** in a chat's **⋯** menu, or drag it onto a project
  heading. Filament shows what moves with it (its folder, settings and memories) before it goes, and Undo brings it
  back.
- **No Project.** A plain new chat starts in **No Project**, first in the chooser, even while another project's chat
  is open.
- **Choose the order of your accounts.** In the model picker or the Library, set which of a coding agent's accounts
  Filament tries first, and which it may use as backups when one runs out mid-chat. Paid use stays off unless you
  allow it, for 15 minutes or an hour at a time, and a turn's preview shows the account it will run on.
- **Flows are now Workflows.** Ask for one with `/workflow` (`/flow` still works). Save a copy of a shipped workflow
  to change it.
- **Watch another machine's threads.** A thread started on another of your machines can be watched, and opened to
  take part, once that machine approves it. **Settings › Remote access › Machine map** shows your machines' links and
  what each one's agents may reach.
- **Chat events for other programs.** Grant one chat or project's events to a program you trust, in **Library ›
  Plugins & Connectors**, by polling, a live stream or a signed webhook.
- **Read instruction files, or not.** A new switch starts a chat without its project's instruction files (such as
  CLAUDE.md or AGENTS.md). It's on by default.
- **Sign in again where you are.** When a connector's sign-in fails, the chat offers to fix it on the spot.

### Better

- **Compaction keeps your prompt cache.** Making room in a long chat no longer rewrites what the agent already read.
  Filament folds older steps on its own where it can, makes at most one paid summary where it can't, and keeps the
  chat's instructions and tools cached through it.
- **Switching agents mid-chat carries everything.** A switch to another agent or model hands over the whole chat, the
  unanswered message included, with one paid summary at most, and says what it carried.
- **The context gauge reads the agent's real window.** It counts from the last compaction, an agent's own included,
  and shows the new figure as soon as a compaction ends.
- **When Filament's tools change, a coding agent's chat is asked.** A session that keeps the tool definitions it
  first read is asked before anything changes it, and **Send as it is** keeps it as it is.
- **The speed pill is steady.** It shows tokens per second averaged over the last minute, counting a coding agent's
  own model calls.
- **Chats on Anthropic models keep their prompt cache an hour** between messages by default. Claude Code chats follow
  Claude Code's own setting.
- **Tool results keep addresses whole.** A long result is cut between items, never through a path, an id or a link.
- **New memories reach chats already running,** once each, and every message carries the repository's Git status.
- **Codex helpers sign in on their own by default,** so their history stays apart from your Recents. Sharing your
  sign-in is your choice, and the first start of 0.9.94 offers the setup once.
- Search finds quoted phrases, terminal tabs cycle, and the sidebar folds.

### Fixed

- **Cleanup no longer follows Windows junctions.** Removing a copy or a checkout could empty the real folder behind a
  junction inside it.
- **Rewind and Undo put back exactly what changed:** another chat's edits stay out, and renames by case, executable
  files and hard links are handled.
- **Stop works the same from every button,** and a retry no longer replays work an interrupted turn already did.
- **Codex wakes and refused messages no longer lose a turn.**
- **A side question you stop just ends,** instead of coming back into the message box in red.
- **An unsent draft stays** when no account is free for Automatic.
- **An Apply's backup copies of your files are encrypted** like the rest of the archive.

## 0.9.93

### New

- **Filament is on JetBrains Marketplace.** The Filament plugin for IntelliJ IDEA, Rider, PyCharm, WebStorm and the
  other JetBrains IDEs (2026.3 or newer) is live: search for Filament in the IDE's **Settings › Plugins ›
  Marketplace**.
- **Run a chat as one of your agents.** The model picker has a new **Custom** tab with your agent cards. Pick one, at
  the start of a chat or in the middle of it, and the chat's agent works as that card, with its instructions, skills
  and models. What it may change still follows the chat's own permission mode.
- **Skills on agent cards.** Any card in **Library › Agents** can carry skills from your Library, as many as you like,
  each **In full** (read from the start) or **On demand** (loaded when it's needed). They go wherever the agent runs:
  as a sub-agent, a coding agent or an orchestrator.
- **Threads can run as your agents.** An orchestrator can start a thread that runs as one of your agent cards, on a
  branch of its own.

### Better

- **Long chats stay quick.** Opening and going on with a long chat is several times faster. Searching a long chat, or
  a coding agent's very long turn ending, no longer freezes Filament for seconds. Folded steps and edit cards hold
  nothing on the page until you open them.
- **Filament starts faster,** most of all the first start after Windows updates its virus definitions, which could
  take several seconds.
- **Memory is ready sooner for your first message.** It searches once for both the briefing and the related memories.
- **Your agent's role survives a compaction.** When an agent's conversation is compacted, an orchestrator's or a
  Custom agent's instructions, and the chat's **Read-only** mode, are given to it again straight away, not only with
  your next message.
- **Find starts at the newest match.** **Ctrl+F** in a chat starts at the bottom, and **Enter** steps up to older
  matches.
- **A chat that only reads stays that way until you say.** Letting a read-only orchestrator's card change things no
  longer frees its running chats by itself: you press to allow it.
- **Cursor is Grok Build / Cursor for good.** The old Cursor connection that 0.9.91 and 0.9.92 still kept is retired.
  Cursor runs on the **Grok Build / Cursor** card, and an old Cursor connection still in **Settings › Coding agents**
  says so on its card.

### Fixed

- **Done notes for your other chats.** While Filament's window is in front, a turn that ends in a chat you aren't
  looking at tells you again.
- **Sub-agents show their own effort.** A sub-agent's model no longer carries the main agent's effort in its name, as
  in "opus-xhigh at high".

## 0.9.92

### New

- **Filament in your JetBrains IDE.** A Filament plugin for IntelliJ IDEA, Rider, PyCharm, WebStorm and the other
  JetBrains IDEs (2026.3 or newer) is on its way to JetBrains Marketplace, and this release is the Filament it works
  with. Filament sits in the IDE's right bar, on the project you have open, and opens in full in an editor tab. Files
  open in the IDE's editor, changes in its diff viewer and terminals in its Terminal, and Filament wears the IDE's
  colours and fonts, light or dark. **Ask Filament** and **Fix with Filament** in the editor's right-click menu put the
  code you're looking at in Filament's message box. Your agents can also use the IDE's own tools, such as its
  inspections and refactors, if you let them.
- **Nothing else to install.** Where Filament isn't on the computer yet, the plugin installs it, runs it quietly behind
  the IDE and keeps it up to date. The IDE, the Filament app and your browser all share the same chats.
- **Moving up to the app is seamless.** Install the Filament app later and it takes over from the plugin's Filament,
  with every chat and setting kept. Work that is running finishes first.
- **Let your IDE in with one press.** While the Filament app runs, the IDE asks it once to let it answer for you. The
  app shows **Allow** with three numbers, and you press the one your IDE shows.

## 0.9.91

### New

- **Grok Build 2.0.** Filament works with xAI's new Grok Build 2.0, as well as 1.0. One card, **Grok Build / Cursor**,
  signs you in with your Cursor account and takes the place of the separate Cursor card. Your Cursor connections move
  over by themselves. Filament also shows how much of your Grok plan is left, and knows how much each Grok model can
  read at once.
- **A redesigned Library.** Skills, Plugins and Connectors each have a page of their own, with clearer cards. A
  **Where** button on each one says where it is on (every chat, a Space or a project) and lets you change one place
  without touching the others. **Show for** shows a list the way one Space or project sees it. Adding a skill, getting
  a plugin and adding a connector are now short, step-by-step sheets. The same controls are in Filament's command line.
- **One "Made" chip for everything a turn made.** Pages, pictures and artifacts are gathered in one chip on the turn,
  so nothing that scrolled up is missed. Press it to open any of them.
- **Routines can ask for your help.** A routine that runs into a problem now shows in **Needs you**, and stays there
  until a later run goes well.
- **Come and talk on Discord.** A small card at the foot of the left bar invites you to Filament's Discord. **Join** or
  **Don't show again**, and it goes for good.
- **Prices for the newest models:** Fable 5.2, Sonnet 5.5, Haiku 5.5 and the Mythos models. A model's prices open
  straight from **Spend**.

### Better

- **The chat stays still while work runs.** The end of the conversation no longer jumps as tools start and finish:
  each call joins its row quietly instead of flashing past, and a page the agent made stays where it was drawn.
- **Antigravity moves on when a quota runs out.** When Gemini says its quota is used up, a helper agent tries the next
  model on its list, and that account rests until its quota resets.
- **A model's refusal is said plainly.** A turn the model refuses now says so, rather than looking finished, and
  **Retry** asks again.
- **Fewer failed requests on the newest Claude models.** Requests that make the model use a tool now work on Fable 5.2,
  Mythos 5.2, Opus 5.5 and Sonnet 5.5.
- **Your unsaved work is kept safe.** Filament asks before you leave a skill with unsaved edits, and before a chat
  opens over a page with unsaved changes.
- **A tidier message box.** The buttons under the message box fold into icons as room runs out.

### Fixed

- The left bar's counts for Memory, Artifacts and Skills update as soon as they change.
- The **Fold now** button's label is no longer cut off, and a continued **Retry** shows in its own turn.
- Many small fixes to the Library's spacing, wording and keyboard use.
