---
name: filament-connectors
description: Load it when the person asks to add, set up, sign in to, switch or remove a connector (MCP server) or a plugin, or how Library › Plugins & Connectors works. It covers the page's three tabs, Show for and the Where button, adding a connector from a marketplace or by hand, a connector's Details, sign-ins and second accounts, Get plugins and marketplaces, a plugin's install sheet and its hooks, and `filament library connectors` and `filament library plugins`.
---

# Connectors and plugins

How an agent reaches a connector's tools once it is on (the `mcp` door, long calls, long answers, time limits), and
skills: the skill **filament-tools**. A project's connectors in its Space: **filament-spaces**.

## In five lines

1. A connector is an MCP server: a program on this computer or an online address, whose tools reach every agent of
   the chats it is on for.
2. A plugin bundles connectors, skills, commands, agents and hooks. It comes from a marketplace (Claude Code's,
   Anthropic's directory, Codex's, one you added) or from what your other apps have on this computer.
3. Each is on per place: All chats, a Space, a project, and a chat's own switch in its settings. **Show for** only
   shows a place; the **Where** button switches one.
4. Keys and sign-ins are kept sealed; a coding agent gets Filament's address for a server, never its token.
5. From a shell: `filament library connectors` and `filament library plugins`.

## The page

- **Library › Plugins & Connectors** has three tabs: **Connectors**, **Plugins** and **Get plugins**. A list is a
  view: **Show for** picks the place it shows (All chats, a Space, a project), and the strip under it says what that
  place changed, with **Back to All chats**.
- A row's **Where** button says where it is on ("On · not in Lumen"). Pressed, it lists every place with its switch:
  one that follows the place beneath says so ("as Work"), one that says its own word has **Reset**. A switch writes at
  the place the popover names, never where Show for stands.

## Connectors

- Import keeps connectors declared off switched off. A plugin can have several connectors with independent switches.
  Use the connector's **Where** to change it. **Reset** keeps the account, note and loading choice. When two
  declarations shared an ambiguous switch, each starts off until you choose it individually.
- On a startup warning, **Open connector** opens that chat's connector. Look for a missing program, folder, required
  file or connection provided by Codex Desktop. Correct the cause on the machine running the chat. **Test** or
  **Test again** checks a runnable connector once. **Disable for** the named place switches off that connector.
  An unconfirmed launcher may still work. Check the plugin's instructions before testing it.
- **Import from other apps…** (Claude Desktop's, Cursor's and Codex's) and **Add connector** stand by the title.
- **Add a connector** searches what the marketplaces on this computer list, those Claude Code installed first; with
  none, one press fetches Anthropic's. **Add** installs its plugin and turns it on for the place its head names
  (**For ▾** picks another), then asks for a token (kept sealed, tested) or a sign-in on its site, tested in the
  sheet once done.
- **Not listed? Set one up by hand…** opens **Set up a connector by hand**: **Paste JSON…** fills it from a server's
  page, else a command and its arguments or an address and its headers; **More options** holds a folder, **Time
  limits** and how its tools load; **Test**; **Save**. Setting `plugins.mcp`: `{name, command, args, env}` or `{name,
  url, headers}`.
- A row's ⋯: **Test now**, **Details…**, **Edit…** (for an inherited one, for the place shown), **Plugin details…**
  for a plugin's connector (or **Open** its plugin, one that brings more), **Undo** a place's changes to it,
  **Remove…**.
- **Details** opens on what fails, with **Test again** and **Edit its settings…**; then the sign-in and each account,
  where it is on, **Settings for ▾** (the account a place signs in as, **Tools for Filament's agent**, **Note for
  agents**), its tools and how it runs.
- **Tools for Filament's agent**: **On demand** (the default) costs one line per server, its tools reached through
  `mcp`; **Always loaded** (`"load": "core"`) sends them whole. Coding agents get every tool of their chat's servers.
- **Note for agents** (**Settings for** a project): a short note per server that guides the agent, like the channels
  the project uses. It guides; it is no wall.
- **Tools off** (`"toolsOff": ["read_file", …]`, the server's own names): tools of a server no agent is given, left out
  of its list and refused if called. The page's editor keeps them as they are; set them from a shell.
- **Steady** (`"steady": true`): an app's own server, often closed (an IDE's). Once it has answered, a chat that begins
  while it is down still names its tools as it last listed them (kept in `mcp-listings.json`); calls say it does not
  answer, and the chat's prompt never moves when it comes back. Any other server down as a chat begins is left out.
- **An IDE's own tools** (the JetBrains plugin): the IDE asks once, *Let Filament's agents use <IDE>'s tools?*; **Allow**
  opens its MCP Server settings where it is off and makes it a steady connector of the project (named for the IDE,
  `rider`), its file, search, terminal and git tools off since every agent has its own. What you change of it in
  Filament, or its removal, stands: the IDE writes it again only when its own address changes. The Filament tool
  window's ⋮ › **Let Filament's Agents Use the IDE's Tools** turns it off for every folder, and on again. While the
  desktop app runs, the IDE adds it with its page's sign-in, which presses for you where the IDE was paired with a code
  from the app's Settings › Remote access; one paired without the app is told *Filament didn't add Rider's tools*.

## Giving an MCP client event access

On this computer, go to **Library** › **Plugins & Connectors** › **Connectors**. Under **Show for**, pick the
project and open **Event access…**. Choose **One chat** and paste its ID from **Copy session ID** in the chat menu,
or choose **Project chats** to include future chats there. Threads and forks need their own chat grant. Hidden,
archived and private activity stays out. Pick the status changes and the duration.
For signed delivery, the owner can check **Allow webhooks** and enter the receiver's exact public HTTPS
address in **Webhook URL**. Use only a receiver that agreed to get these events. Keep credentials out of
the URL. Leave this off for polling or streaming alone. Choose **Grant access**.
Choose **Copy token** within five minutes to activate access. Closing before you copy cancels it.
You can copy once. Put the token directly into the client's credential manager. Never ask for it in chat.
If confirmation fails, **Retry activation** uses the same grant without another copy.

The client reads `/mcp/events` by polling or streaming. With approval it can call `events/subscribe`
with its own signing secret and renew before `refreshBefore` with its saved cursor. Keep the secret in
the client and receiver, never chat. **Refresh** shows delivery failures and abandoned counts.
Only IDs, status and timing are shared. No message text,
tool output or permission to act goes with it. **Revoke** disconnects readers and deletes that grant's history.
Under **All chats**, **Event access…** lists every grant for revocation. From a shell, use
`filament library connectors events list` and `filament library connectors events revoke <grant-id>`.
`--project` includes grants for individual chats there. `--chat` lists direct grants only.
See `docs/mcp-events.md` for the client protocol and replay limits.

## Signing in

- A remote server that asks for an account: its row says *Needs you to sign in*; **Sign in** opens the server's own
  page in a new tab; once allowed, the row says *Signed in on <host>* and a test shows its tools. It waits with *Open
  it again* and *Cancel*. From another computer: sign in on the machine itself, or **Sign in here** and paste back the
  address the browser lands on (**Paste the address…**).
- When a connector in a chat asks Filament for sign-in, **Sign in** above the message box shows which account and
  host will be used. **Connectors** opens this chat's settings to choose another account. **Dismiss** hides this
  warning. **Cancel** ends a pending sign-in. Start again if the chat request expires after ten minutes.
  On another computer, paste the browser's return address only into the sheet that opened the page. Never send it in chat.
- Filament checks the connector by listing its tools. A successful check lets you ask again on the next message.
  No tool call is repeated automatically. A view-only window or a mirror of another machine's chat cannot sign in.
  For an agent's own connector, follow that agent's account settings.
- `filament library connectors --chat <id>` and `show <name> --chat <id>` name the account to sign in with.
  Open that chat to finish. The CLI leaves browser links and pending request IDs out of JSON.
- One sign-in per address and account. **Sign out…** beside an account in **Details** ends it for every place that uses it, and
  **Forget…** drops one its server ended.
- A server that lets no app register: Sign in asks for the client ID (and secret) made on its site, and shows the
  address to make it with. One that turns Filament down (Figma's online server): *Sign-in refused by …*, with its guide
  where it names one, and the client ID route under *I made an app on …'s site…*. A setup's sign-in step has that
  route folded under its Sign in from the start (*… lets no app sign in by itself?*), with the return address; a
  refusal opens it by itself. One that offers no sign-in takes a key as its `Authorization` header in **Edit…**.
  Tokens stay sealed in `mcp-sign-ins.json`.
- A second account: **Details** › **Sign in with another account…** keeps it (*work*); **Settings for ▾** picks the
  account for all chats, a Space or a project, from the next message; **Reset** goes back to the one it inherits. A
  plugin's connector too: its Details names the places that sign in as each account.
- A plugin's connector that waits for a value (a personal access token) says so on its row with **Finish setup…**;
  **Save and test** keeps it sealed and tests it.

## Plugins

- The **Plugins** tab lists those installed at the place Show for picks, each with what it brings, an update that
  waits and its **Where** button (`plugins.on`). One that brings only connectors stands under Connectors at every place,
  off where it is off: its Where button turns it on or off, and ⋯ › **Remove…** uninstalls it. **On this
  computer** counts the plugins your other apps (Claude Code, Claude Desktop, Codex) have that you could add, **See
  them** leading there; **Get plugins** stands by the title. The two tabs keep up with each other: a plugin installed,
  switched or given its values shows under Connectors at once. A connector with its own switch can stay off
  while the rest of its plugin works.
- **Get plugins**: where plugins come from in a column (**On this computer**, each marketplace Claude Code uses,
  Anthropic's directory, Codex's, yours), each with how many it lists or why it cannot be read. On the right, a card a
  plugin with what it brings: *Installed* and **Open** for one you have, else **Add…**, which opens the install sheet
  and installs nothing on the press; **Show 30 more** under them. A plugin kept in a repository is looked at in the
  background (its JSON files alone, kept by commit): its card says *Reading what it brings…* until its chips come in,
  the page shown read first.
- ⋯ on a marketplace of yours: **Refresh its list**, **Remove…**. **Add a marketplace…** takes a GitHub owner/repo, a
  git or marketplace.json address, or a folder; with none, **Add Anthropic's marketplace** is one press. From a
  repository of many plugins, installing checks out that plugin's folder alone.
- The install sheet: what it adds, part by part; its hooks off until **Let its hooks run** is ticked; every place
  inline; the values it asks for; what it costs every message; a button that says what happens (**Install for
  <place>**, ", with 1 hook").
- Installed, its sheet: **Where it's on**, each place with **Turn off** and **Let its hooks run** or **Stop its
  hooks**; **Turn on for…** another, its hooks there as they run beneath unless ticked otherwise (turning it on never
  stops hooks that ran there); **Values for ▾** and **Save values**; what it adds, its connectors with how their tools
  load; **Details**; **Check for updates**; **Uninstall…**, what it saved kept unless ticked.
- Hooks: Filament runs a plugin's command hooks at seven moments (before and after a tool call, a prompt sent, a
  session's start, before a compaction, the turn's end, a sub-agent's end); the sheet says which it would not run and
  why. Its Where speaks of hooks only for one that has some.

## From a shell

For the person: `filament library connectors` lists what reaches every chat (`--chat <id>` or `--project <folder>` for
one place). `filament library connectors show <name> --chat <id>` gives its startup status without printing
environment or header values. Use `off <name> --chat <id>` to disable only that connector in one chat.

- `add <name> --command <program> --args a,b` (the program alone, its arguments in `--args`; or `--url <address>`,
  `--type sse`; `--note <words>`; `--tools-off a,b`) adds one. Its env and headers, which may hold keys, go on stdin
  alone (`--json-stdin` with `{"env": {"NAME": "value"}}`), never as a flag.
- `edit` takes the same fields and keeps the rest (env and headers by name, `null` taking one out; `--note ""` clears
  the note, `--tools-off ""` gives every tool back); `on`, `off` (for one chat too: its own switch), `inherit` (that
  switch taken back alone).
- `test <name>` connects and lists its tools; `remove <name> --yes` takes out the place's own (on one from beneath,
  all the place says of it: switch, account, loading, note); `tidy` takes out of a place's list what its chats cannot
  read, which the list says.
- `where <name>` says where it stands at every place (all chats, each Space, each project) and why; skills and plugins
  take `where` too.
- Adding one, changing it (but for its note), switching one on or back to what it inherits, and a test start a
  program: the person's press while the desktop app runs. So is any write, `remove` too, that starts a server at the
  place or one beneath it (a list the chats could not read read again). Sign-ins stay the page's.
- `filament library plugins` lists the plugins installed and where each is on; `library plugins on|off|inherit <id>`
  at a place (on is a press); `where <id>` adds a HOOKS column (run or off at each place) for one whose hooks Filament
  runs. Installing stays the page's.
