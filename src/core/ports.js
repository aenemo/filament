// @ts-check
// The ports: what the application and the pure algorithms ask of the outside world, named as contracts so a fake can
// stand in for the real thing in a test and so no module has to know which service is behind it. A port is added here
// when code that consumes it exists; nothing below is speculative. Like types.js this module has no runtime code.

/** @typedef {() => number} Clock  milliseconds since the epoch, injected so pure code never reads `Date.now()` itself */

/**
 * The clock Filament's wake timers run on — a chat's come-back (adapters/tools/hands.js) and its idle check-in
 * (app/sessions/idle-wake.js) — and that the start reads to tell a kept one still to come from one whose time came
 * while Filament was not running: the time, and a timer that holds no process open. The system's everywhere
 * (adapters/tools/wake-clock.js); a test's, held still across a restart, through server.js `overrides.wakeClock`.
 * @typedef {{ now: Clock, setTimeout: (fn: () => void, ms: number) => unknown, clearTimeout: (timer: unknown) => void }} WakeClock
 */

/**
 * A file kept whole, written off the server's thread: `text` as the whole of `file`, after the writes of it asked
 * before, a write cut short leaving the file as it was. → once a write that holds it, or a newer text, is in place, or
 * failed (`failed` is told): it never rejects. adapters/agents/whole-file.js `writeWhole`, handed to a service that
 * keeps a file (services/agent-accounts.js) at the composition root.
 * @typedef {(file: string, text: string, failed: (e: Error) => void) => Promise<void>} WholeFileWrite
 */

/**
 * One call to memory's model. Implemented by the memory service's `callModel`, which routes to memory's model for the
 * chat the call names (`chainId`), records the child request and applies the caller's timeout.
 * @typedef {(call: { system: string, user: string, purpose: string, chainId?: string }) => Promise<string>} Summarizer
 */

/** A cached slice summary as the archive stores it. */
/** @typedef {{ text: string, tokens?: number | null, chars?: number, model?: string | null }} SliceSummary */

/**
 * The per-slice summary cache keyed by content hash (`sliceKey`), so a second compaction over the same turns never pays for
 * the same slice twice. Implemented over the archive's `trim_slices` table; both methods are optional and may throw —
 * the pass treats a failing cache as an empty one.
 * @typedef {{ get?: (key: string) => string | null, put?: (key: string, value: SliceSummary) => void }} SliceCache
 */

/**
 * Where a long pass reports its progress: the compaction's progress, as its chat shows it. `percent` is of the whole
 * pass; `slice`/`slices`/`tokens` are present when a step concerns one slice.
 * @typedef {(p: { step: string, message: string, percent: number, slice?: number, slices?: number, tokens?: number }) => void} ProgressSink
 */

/**
 * The live configuration as the running app sees it: `get()` the current object, `set(next)` replaces it whole
 * (normalised) and tells every subscriber, `save()` writes it, `reload()` re-reads the file, `onChange(fn)` returns
 * the unsubscribe. `loaded` is what loading reported besides the config. A save or a reload moves `version()` on and
 * tells `onSaved`; `at(v)` is what a recent version held, or null once it is too old. `unreadable()` names the places
 * whose stored value this secret.key cannot open, which the file keeps; `save({ forget })` lets those it names go.
 * @typedef {{
 *   dataDir: string,
 *   loaded: { created: boolean, file: string, secretProblems: string[], retired: { teams: boolean } },
 *   get: () => any,
 *   set: (next: any) => any,
 *   reload: () => any,
 *   save: (o?: { forget?: string[] }) => string,
 *   unreadable: () => string[],
 *   version: () => number,
 *   at: (version: number) => any,
 *   onChange: (fn: (cfg: any) => void) => () => void,
 *   onSaved: (fn: (version: number) => void) => () => void,
 * }} ConfigStore
 */

/**
 * One published event as the bus hands it to its subscribers: `seq` is monotonic across every topic (the run log keeps
 * it with each event of a run); `payload` is exactly what the producer published.
 * @typedef {{ seq: number, ts: number, topic: string, payload: any }} BusEntry
 */
/**
 * The event bus every surface reads from: `publish(topic, payload)` delivers to that topic's subscribers and the
 * `"*"` subscribers, synchronously and in publication order, and keeps nothing; `subscribe` returns the unsubscribe.
 * @typedef {{
 *   publish: (topic: string, payload: any) => BusEntry,
 *   subscribe: (topic: string, fn: (payload: any, entry: BusEntry) => void) => () => void,
 * }} EventBus
 */

/**
 * What a check of an agent's account came to (*Check now*, HarnessV3-ACP AC3-6): whether its plan's windows were read,
 * and the words for what it found — the plan as it was, or why none was read — null where the account it answered says
 * it all.
 * @typedef {{ read: boolean, said: string | null }} AccountCheck
 */
/**
 * The bridge that runs an agent's turns for an upstream — an ACP agent process, Codex's app-server or the Cursor SDK
 * in-process — as the application calls it. A turn outlives one HTTP reply when the agent needs the client's hands, which is why this is
 * a session holder and not a function: `run` starts a turn, `turnForRequest` finds the one a request continues,
 * `resume` / `interrupt` / `drain` / `detach` steer it, and the rest reads or forgets what the bridge remembers.
 * Signing in and out is each agent's own (HarnessV3-ACP AC3-7): `signInWays` names them — a program run in a
 * terminal (an ACP agent's own, else its CLI's), a page in the browser (`signIn`: Codex's app-server, Cursor's SDK,
 * which makes a key; an ACP agent's `authenticate`, whose page it opens itself: no `url`), or a key the person pastes,
 * which `signIn` takes as `key`; a page that can't open names a program instead (its error's `instead`). `signsOut` says whether
 * it has a sign-out of its own; `signOut` may ask for the upstream's key to be forgotten. `letGo` stops an upstream's
 * agent processes, so its next turn starts in its login as it now stands; `lastUsedOf` says when an upstream's agent was
 * last used (ms; 0 where it knows of no use), an update of its program waiting an hour past it (app/agent-updates.js). `listen` shows a cycle the agent began by
 * itself as a turn of the harness chat its session belongs to (HarnessV3-ACP AC3-9): no prompt goes out. `holds` says
 * whether the bridge keeps a session for a harness chat, the one its next turn goes on in (HarnessV4_Tasks C26).
 * `record` says where the agent keeps its own record of that session, for Filament to read: its id and the folder its
 * files are under (Codex's rollouts), and whether the session holds less than the chat for good; or null. `staleTools`
 * says, in words, what of the tool definitions that session first read went stale since, where its agent keeps them.
 * `summarizes` says how the agent can write Filament's summary of a harness chat from the session it holds open — in a fork of it,
 * or in the session itself — or that it can't (null); `summarize` has it write one (HarnessV3-ACP AC5-4). `compacts`
 * says whether the agent compacts that session itself when asked — keeping a fork of it from before, or not — or that
 * it can't (null); `compactOwn` has it compact (AC5-5): `record` lists the compaction and names the row the session
 * stands on from then on, and the fork stays as the session from before, for Undo. `checkAccount` asks the agent of its
 * account afresh (*Check now*, HarnessV3-ACP AC3-6), and says what the check came to where there is something to say.
 * `onSignIn` hears what a session opened or refused outside a turn — the one an agent's models are read from — shows
 * of its sign-in: opened, or refused asking for one, in the refusal's words.
 * `restByRequest` has the agent let go of the session a request's conversation holds, where it holds one open between
 * turns, while the bridge keeps the record: a sub-agent's exchange ends with it, and its follow-up opens the session
 * again (HarnessV4_Tasks E15, step 1). `askOn` puts a question to the person on the turn at work now of the chat
 * whose turns give their servers under `door` at Filament's MCP door (their `toolsAt.door`), else to nobody: a chat's
 * MCP server asking in the middle of a call there (s6 g-gateway); `liveOn`, whether such a turn runs now.
 * `judgesAtDoor`: its agent's program calls its servers' tools asking nobody (Cursor's SDK), so the door judges each
 * call there by the chat's switch on its turn at work (`permitOn`), which settles where it may run and throws where not.
 * @typedef {{
 *   run: (opts: any) => Promise<any>,
 *   askOn?: (door: string, form: any, o?: { signal?: AbortSignal | null }) => Promise<any>,
 *   liveOn?: (door: string) => boolean,
 *   judgesAtDoor?: boolean,
 *   permitOn?: (door: string, agent: { id: string, name: string }, calls: { name: string, input: Record<string, any>, reads?: boolean }[], what: string, o?: { signal?: AbortSignal | null }) => Promise<unknown>,
 *   listen?: (opts: any) => Promise<any>,
 *   turnForRequest: (args: any) => any,
 *   resume: (args: { turn: any, results?: any[], onEvent: (ev: any) => void, signal?: AbortSignal | null }) =>
 *     Promise<any>,
 *   interrupt: (turn: any, reason?: string) => Promise<any>,
 *   drain: (turn: any, onEvent: (ev: any) => void) => number,
 *   detach: (turn: any) => void,
 *   attach: (args: any) => Promise<any>,
 *   peekByRequest: (args: any) => any,
 *   forgetByRequest: (args: any) => boolean,
 *   restByRequest?: (args: any) => Promise<void>,
 *   pluginsHeld?: (args: { upstream: any, format: string, body: any, cwdHint?: string | null, conversationId?: string | null }) => { ids: string[], hooks: boolean } | null,
 *   listSessions: (upstream: any, req?: { format: string, body: any, cwdHint?: string | null } | null) => Promise<any>,
 *   listModels: (upstream: any, opts?: { force?: boolean }) =>
 *     Promise<{ names: string[], labels?: Record<string, ModelLabel>, caps?: Record<string, import("./routing.js").DiscoveredCaps>,
 *       source: string, error?: string, keyed?: string[], keyNote?: string }>,
 *   offer: (upstream: any, opts?: { force?: boolean }) => Promise<any>,
 *   processInfo: (upstreamId: string) => any,
 *   test: (upstream: any) => Promise<any>,
 *   onAccount: ((upstreamId: string, report: import("./agent-limits.js").AccountReport) => void) | null,
 *   onSignIn: ((upstreamId: string, signedIn: boolean, said?: string) => void) | null,
 *   checkAccount: (upstream: any) => Promise<AccountCheck | void>,
 *   useResetCredit?: (upstream: any) => Promise<string>,
 *   signInWays?: (upstream: any, o?: { start?: boolean }) => Promise<SignInWay[]>,
 *   signIn?: (upstream: any, o: { way: string, name: string, signal: AbortSignal, key?: string }) => Promise<{
 *     url: string | null, code: string | null,
 *     done: Promise<{ ok: boolean, error: string | null, key?: string, expiresAt?: number | null }> }>,
 *   cancelSignIn?: (upstream: any) => Promise<boolean>,
 *   signsOut?: (upstream: any) => boolean,
 *   workerProblem?: (upstream: any) => string | null,
 *   workerHistory?: (upstream: any) => Promise<"separate" | "shared" | "blocked">,
 *   signOut?: (upstream: any) => Promise<{ forgetKey?: boolean } | void>,
 *   letGo?: (upstreamId: string) => void,
 *   lastUsedOf?: (upstreamId: string) => number,
 *   holds?: (where: AgentChat) => boolean,
 *   record?: (where: AgentChat) => { session: string, folder: string, partial: boolean } | null,
 *   session?: (where: AgentChat) => string | null,
 *   staleTools?: (where: AgentChat) => Promise<string | null>,
 *   summarizes?: (where: AgentChat) => "fork" | "session" | null,
 *   summarize?: (o: AgentChat & { instruction: string, signal?: AbortSignal | null }) => Promise<AgentSummary>,
 *   compacts?: (where: AgentChat) => "fork" | "session" | null,
 *   closed?: (where: AgentChat) => boolean,
 *   compactOwn?: (o: AgentOwnAsk) => Promise<AgentOwnCompaction>,
 *   running: (upstreamId: string) => boolean,
 * }} AgentBridge
 */
/**
 * A harness chat as an agent bridge keys it: the upstream, the folder its turns name (`x-filament-cwd`) and the chat's
 * conversation id (`chain:<id>`). `base` is the chat's newest compaction, as its next turn names it (AC5-1): a session
 * standing on another is not the one that turn goes to — an undo brings the one from before back — and neither writes
 * Filament's summary nor compacts itself (AC5-5).
 * @typedef {{ upstream: any, cwdHint?: string | null, conversationId: string, base?: number | null }} AgentChat
 */
/**
 * The summary an agent wrote for Filament (HarnessV3-ACP AC5-4): what it said, where it wrote it, and the tokens it
 * spent as the agent counts them (null where it said none).
 * @typedef {{ text: string, how: "fork" | "session", usage: { input: number, output: number, cacheRead: number, cacheWrite: number, total: number | null } | null }} AgentSummary
 */
/**
 * The agent's own compaction of a harness chat's session, asked for (HarnessV3-ACP AC5-5): what to keep (`keep`, the
 * agent's own instructions where it takes some), whether to fork the session first (`fork`), and `record`, which lists
 * the compaction once the agent says it compacted and answers the row's id — the chat's compaction the session stands on
 * from then on. `onEvent` takes the compaction's events as the agent says them.
 * @typedef {AgentChat & { keep: string, fork: boolean, record: (facts: AgentOwnCompaction) => number,
 *   signal?: AbortSignal | null, onEvent?: ((ev: any) => void) | null }} AgentOwnAsk
 */
/**
 * How the agent's own compaction went, as it said it: its context's tokens before and after where it named them (0
 * where it did not), the time it took, what it spent, whether a fork keeps the session from before, whether it was
 * given what to keep (`instructed`: Codex's compaction takes no instructions), and the summary its context goes on
 * from (`summary`), where it hands one over and its session held the whole chat: Filament's copy of the chat starts
 * from it then. Codex and Cursor hand none over. `kept`: the messages it kept whole outside that summary, by the ids
 * its own conversation gives them, in order, where it says it kept any (Claude keeps its newest answer): the newest
 * turn's record places them (sessions/compactor.js `own`). `owes`: its session held less than the whole chat, so what
 * it compacted is not the chat's (adapters/agents/compactions.js `owes`): Filament's copy does not follow it.
 * `compactionId`: the agent's own id for it, where it names one: one compaction is one row of the chat's. `bare`: its
 * figure after counts its messages alone, its prompt and tools beside them (Claude's). `session`: the agent's session it
 * compacted, whose next turn alone counts what it held after it.
 * @typedef {{ tokensBefore: number, tokensAfter: number, ms: number, usage: AgentSummary["usage"], forked: boolean, instructed: boolean, summary?: string,
 *   kept?: string[], owes?: boolean, compactionId?: string, bare?: boolean, session?: string }} AgentOwnCompaction
 */
/**
 * Where a coding agent's call to Filament's own tools stands (HarnessV3-ACP AC4-2, AC4-5): the agent's folder and
 * upstream, the session it runs in and the session's turn the call is filed on (none outside a session), whether the
 * session has the task graph's tool, whether it has a graph task's `report` (a sub-agent's on a task, AC6-1),
 * whether a plain chat was given Filament's agent tool (`launch`,
 * HarnessV4_Tasks E12 step 2), whether its chat shows the agent's visuals (`visuals`, HarnessV4_Visuals_Plan E16: kept
 * on the call's turn, `by` the sub-agent whose run it is and which of its exchanges — one no turn launched keeps them
 * on its session, VS-D48 — under the id and round of the agent's own call the call came in where its bridge can say
 * which, `callOf`), whether its chat makes the agent's artifacts (`artifacts`, HarnessV4_Artifacts_Plan E18: the
 * model the agent runs on names who made a version, `model`, and a folder is published from its folder or the ones
 * its chat adds, `dirs`), how long the agent lets one of Filament's calls run (`patienceMs`: a wait answers within
 * it, and a launch that takes longer runs on), and the running turn's events, where a graph that changed is drawn,
 * a visual drawn or an artifact published is announced and a report given reaches its run. `thread`: its agent is a
 * harness chat's own, which starts threads (app/threads.js); `flow`, which designs flows beside it
 * (HarnessV4_OneAgent_Plan OA3). `browser`: its agents drive the chat's browser (HarnessV4_AgentTools_Plan AT-D7), a
 * call judged by the chat's switch (`permit`, which may ask the person, its card
 * withdrawn by the call's `signal`, so no yes runs a call the agent no longer waits on; `judgeNow`,
 * what it would answer now, asking nobody) — a sub-agent's in tabs of its own, by `by`'s id and name. `space: false`: its agent goes without the project's Space, its
 * card switched it off (HarnessV4_ShippedAgents_Plan SA2). `checklist: false`: its agent goes without Filament's
 * checklist, the person switched the loop's plan off (k13). `skills`: its chat offers skills, which the skill tool reads
 * at each call (HarnessV4_Skills_Plan S1-1). `confined`: the turn is for a caller that reaches its own project's
 * sessions alone (another machine without the admin token), and so are memory's tools. `leftOut`: Memory settings leave
 * its chat out (D4 of 11-01): none of memory's tools. `rowless`: memory keeps no row of the turn — it leaves the turn
 * out for a reason of its own, or its situate or prepare failed — so the chat's own agent's pictures are kept on its
 * session while it runs.
 * @typedef {{ cwd: string, upstream: string, chain: string | null, turn: string | null, run?: string | null, graph: boolean,
 *   report?: boolean, confined?: boolean, leftOut?: boolean, rowless?: boolean, launch?: boolean, held?: boolean, visuals?: boolean, space?: boolean, checklist?: boolean, by?: { id: string, exchange: number, name?: string } | null,
 *   artifacts?: boolean, thread?: boolean, flow?: boolean, browser?: boolean, skills?: boolean, ask?: boolean, model?: string, dirs?: readonly string[],
 *   permit?: ((calls: { name: string, input: any }[], what: string, o?: { signal?: AbortSignal | null }) => Promise<{ asked: boolean }>) | null,
 *   judgeNow?: ((calls: { name: string, input: any }[]) => "run" | "ask" | "refuse") | null,
 *   modeNow?: (() => string | null) | null,
 *   askPerson?: ((form: any, o: { signal?: AbortSignal | null, again?: (() => any) | null }) => Promise<any>) | null,
 *   rulesAsk?: ((calls: { name: string, input: any }[]) => string | null) | null,
 *   callOf?: ((name: string) => Promise<{ id: string, round: number } | null>) | null, callIsOwn?: ((name: string) => Promise<boolean | null>) | null,
 *   tell?: ((text: string) => void) | null, patienceMs?: number, emit?: ((ev: any) => void) | null, redact?: ((text: string) => string) | null, weighs?: boolean,
 *   signal?: AbortSignal | null, fenced?: boolean, results?: string | null, resultBytes?: number | null, env?: Record<string, string> | null,
 *   cardOff?: (() => import("./tools-off.js").CardOff | null) | null }} AgentToolCtx  `signal`: aborted once the call should stop — its turn ended or was stopped, or the agent let go of it;
 *   `cardOff`: what the card in force goes without as the call comes (a sub-agent's own, else the chat's orchestrator's);
 *   `env`: what a command it starts is given over the hands' environment (a worker's worktree and the developer's folder);
 *   `run`: the running turn's run in the run log, which every turn has, a row of memory's (`turn`) or not;
 *   `results`: the conversation's key, the one Filament keeps its tools' answers whole under (app/result-store.js, s6
 *   g-results), which the recall tool reads a pointer back by, with or without a chat; `resultBytes`: the bytes of an
 *   answer the agent's program hands its model whole (core/result-fit.js `resultBudget`), which a part read back keeps
 *   within, none where none was measured;
 *   `fenced`: the running turn is of another machine's agents' chat without Full control (app/acp-turn.js `fenced`),
 *   whose reads keep out of a repository's own .git and a credentials folder (t-lsp-fence);
 *   `weighs`: the call is a fork's that weighs the person's note beside the running turn (k16), which only reads and
 *   takes nothing the turn is owed;
 *   `redact`: the chat's redaction the call's answer goes through (agent-tools.js), as it read it for the call — what
 *   the call hands the agent later (a background command's end) goes through it too;
 *   `callIsOwn`: whether the call came in the agent's own call or a sub-agent's of its own, which calls over the agent's
 *   session (agent-run.js `callIsOwn`) — null where that cannot be told;
 *   `askPerson`: a form put to the person on the running turn's card, answered as its answer (turn-bridge.js
 *   `askPerson`, asks.js's shapes) — a command's ask on another machine (the remote-agents plan's c-tools); `rulesAsk`:
 *   the chat's ask or review rule that speaks for calls whatever its mode, which asks first for one there; `modeNow`:
 *   the chat's mode now, which a command there is judged in (null where no turn runs) — and a served ask's question
 *   (`ask`: Filament's ask, served where the agent's program has none of its own, catalogues.js `agentServedAsk`, SS-08),
 *   whose answer that lands while no call waits on it reaches the agent by `tell`: words of Filament's into the running
 *   turn, at its agent's next step
 */
/**
 * A coding agent's session's door to its chat's MCP servers (http/mcp.js, s6 g-door): the chat at Filament's MCP door
 * (http/mcp-connector.js; its turn's `toolsAt.door`), the names of its servers the session was given there, and how the
 * agent is served them — its program's probed limits by name (`shape`), and the key of the session's split of its
 * budget for its servers' tools where it keeps only so much (`split`, http/mcp.js `splitFor`, s6 g-agy).
 * @typedef {{ chat: string, servers: string[], shape: string | null, split: string | null }} McpDoor
 */
/**
 * A session's split of its agent's budget for its servers' tools (core/tool-shape.js `shapeTools`, s6 g-agy), made as it
 * opens and held for it: its key (the connector holds each server's share under it), by server the own names of the
 * tools it declares, and of those at Filament's door, why; what the declared set weighs (`bytes`) within `room`, and
 * `over` where Filament's core set alone passes it.
 * @typedef {{ key: string, declared: Record<string, string[]>, door: Record<string, { tool: string, why: string }[]>, bytes: number, room: number, over: boolean }} ToolSplit
 */
/**
 * A call the agent made itself of one of its chat's servers' tools, at the server's address, that Filament's MCP door
 * handed back as it ran past the agent's own clock (http/mcp-connector.js, s6 g-time), as the door tells the chat's turn:
 * the tool as the agent's calls of it are named (`mcp__<server>__<tool>`, by the name it was given) and its arguments,
 * which find the agent's call it came in, and `pair`, which makes that call the one the person's hooks after it run
 * under once its answer is handed over through a wait. The agent's call itself ends with the hand-back's words, on
 * which no hook after it runs.
 * @typedef {{ name: string, args: Record<string, any>, pair: (callId: string) => void }} HandedBack
 */
/**
 * How an agent was given one of its chat's MCP servers, as a turn met it (s6 g-ui): Filament's door as the agent's
 * session listed the server's tools (http/mcp-connector.js), the loop as its turn offered them (app/agent/turn.js). Of
 * the tools the server lists (`tools`), those in the agent's own list (`direct`), those it reaches through Filament's
 * lookup alone (`door`, the mcp tool) and those it reaches no way (`left`); `problem`, why the server could not be
 * reached, the same words while it stays down, and `stale` where the agent was given the tools it last listed
 * meanwhile. One that names no `tools` (a request that met the server down, or up again) leaves the counts as they were.
 * @typedef {{ server: string, tools?: number, direct?: number, door?: number, left?: number, problem: string | null, stale?: boolean, identity?: string, signIn?: boolean }} McpReach
 */
/**
 * What Filament keeps whole of the tool answers a reader took only a head of, and the binary parts its program would
 * lose, each conversation's under its key (app/result-store.js, s6 g-results): `put` an answer, its pointer back; `get`
 * it by its pointer; `putFile` a part's bytes, the path back; `filed`, whether a path is one such part of a conversation's.
 * @typedef {{
 *   put: (key: string, text: string) => Promise<string>,
 *   get: (key: string, ref: string) => string | null,
 *   getAsync?: (key: string, ref: string) => Promise<string | null>,
 *   putFile: (key: string, bytes: Uint8Array, ext: string) => Promise<string>,
 *   filed: (key: string, path: string) => boolean,
 *   memory?: () => { folders: number, bytes: number, lastReadBytes: number },
 *   sweep: () => Promise<void>,
 *   close: () => void,
 * }} ResultStore
 */
/**
 * Where Filament's MCP server stands for the conversation behind a token (src/http/mcp.js; each bridge's
 * `contextForMcpToken`): the conversation and its newest turn, the agent's folder and upstream, whether the session was
 * given Filament's hands (`native`), memory's chain, the running turn's id and events, the task graph's tool, a graph
 * task's `report` (AC6-1), a plain
 * chat's agent tool (`launch`) and how long its agent lets one of Filament's calls run (`patienceMs`), the visual tools
 * of a chat that shows them (`visuals`, E16), the artifact tool of one that makes them (`artifacts`, E18), the flow
 * tool of a harness chat's own agent (`flow`, OA3), the chat's browser
 * (`browser`, with `permit` and `judgeNow`, AT-D7), a command's ask on another machine put to the person (`askPerson`,
 * the remote-agents plan's c-tools) and the rule that asks first for one (`rulesAsk`), the skill tool of a chat that offers skills (`skills`,
 * HarnessV4_Skills_Plan S1-1), a session that writes Filament's summary (`writing`, AC5-4), a
 * harness chat's (`chat`), and a chat Memory settings leave out (`leftOut`, D4 of 11-01: its newest turn says so, or
 * the turn opening its session), which is offered none of memory's tools. `confined`: whether the caller reaches its own
 * project's sessions alone, as the newest turn or the turn opening the session says; unsaid where neither places the
 * caller, and memory's tools keep to the project's sessions then. `by` and `space`: the sub-agent the session is, and a
 * card without the Space, as the turn opening the session says them before any turn is the session's.
 * `settled`: the same once the turn the call is for is known, the one the session's own requests find (the bug
 * report's P1). `listed`: told the names the server listed at the address, Filament's own hand for the session's
 * permission requests (turn-bridge.js `loopCalls`). `split`: the session's split of its agent's budget for its servers'
 * tools (`ToolSplit`, s6 g-agy), as the turn opening it plans, else as it opened — Filament's own listed by its share, the
 * rest at its door; `reserve`: what of that budget its program spends besides, its skills, which the split leaves it;
 * none where it keeps them all. `shape`: the
 * agent's program's probed limits by name (core/tool-limits.js `limitsKey`), which Filament's own tools are shaped for
 * (core/tool-shape.js, s6 g-shape); none for an agent no probe measured. `door`: the session's door to its chat's servers
 * at Filament's MCP door (`McpDoor`, s6 g-door), as the turn opening it plans, else as it opened; none where it has none.
 * `hookAnswer`: what the running turn answers one of its agent's hooks (http/agent-hooks.js), none between turns or
 * where its bridge takes none — told the agent hung the hook up (`signal`), how to hold it for the person's answer
 * (`holding`) and whether its answer reached the agent (`sent`: adapters/agents/turn-bridge.js `HookHold`);
 * `hookFault`: a fault of Filament's own in answering one, said once on the turn's record. `hookFor`: where the
 * session's agent runs the hooks given at this address before other sessions' calls too (Antigravity's process runs
 * every hooks folder it was given before a call of any of its sessions), the context a hook is answered in, by the
 * session its payload names: that session's conversation, with the turn on it; none where it names this one's, or one
 * no conversation holds. `hookTool`: where the
 * session's agent calls a tool of Filament's server for its hooks (Codex's, codex/hooks.js), the door's answer in the
 * words it takes; none elsewhere, and the tool is none of the session's (http/mcp.js `#hook`). `privacyChain`: the chat the
 * session's answers go by where `chain` names none — between its turns, the one its conversation was last given — and
 * `redact`, the running turn's redaction as it read the chat's settings at its start: what Filament answers the session
 * goes through the chat's redaction (k15), read as its settings stand, else the turn's. `weighs`: the address is a
 * fork's that weighs the person's note beside the running turn (k16): bound to no turn, its calls refused but reading,
 * its hooks answered by its own handle. `ownHooks`: a fork that only reads, bound to no turn — that one, or one writing
 * Filament's summary (AC5-4) —, whose hooks its own handle answers (a fault where it has none). `handsOff`: Filament's hands the person switched off (k18, core/tools-off.js
 * `FILAMENT_HANDS`), kept from the session's list as it opened (or as the turn opening it plans) and refused when called.
 * `results`: the conversation's key at Filament's MCP door (its turn's `toolsAt.door`), the one Filament keeps the
 * session's answers whole under (app/result-store.js, s6 g-results); none where no door holds the chat's servers.
 * `doorAlone`: the session is given Filament's own tools another way (Cursor's SDK, as its custom tools), and its
 * address holds the door alone, for its chat's servers' calls handed back past its program's clock (s6 g-time).
 * `opened`: at a session's own address, told what the server answered its agent's `initialize` and `tools/list`, as
 * they went out, which its bridge keeps with the session's token; `asOpened`: at the address of a fork of the session,
 * what was kept so (`McpOpened`), which the fork is answered in place of what the settings would give now — its
 * prompt is the session's, which the provider's cache holds; none where nothing was kept.
 * @typedef {{ conv: any, turn: any, cwd: string, upstream: any, native: boolean, chain: string | null, privacyChain?: string | null, redact?: ((text: string) => string) | null, weighs?: boolean, ownHooks?: boolean, handsOff?: string[], results?: string | null, doorAlone?: boolean,
 *   opened?: ((part: "initialize" | "tools", answer: any) => void) | null, asOpened?: McpOpened | null,
 *   turnId: string | null, graph: boolean, report?: boolean, launch?: boolean, held?: boolean, visuals?: boolean, artifacts?: boolean, thread?: boolean, flow?: boolean, browser?: boolean, skills?: boolean, ask?: boolean, leftOut?: boolean, confined?: boolean, patienceMs?: number, writing?: boolean, by?: any, space?: boolean, checklist?: boolean, split?: ToolSplit | null, reserve?: number, shape?: string | null, door?: McpDoor | null,
 *   permit?: ((calls: { name: string, input: any }[], what: string, o?: { signal?: AbortSignal | null }) => Promise<{ asked: boolean }>) | null,
 *   judgeNow?: ((calls: { name: string, input: any }[]) => "run" | "ask" | "refuse") | null, modeNow?: AgentToolCtx["modeNow"],
 *   askPerson?: AgentToolCtx["askPerson"], rulesAsk?: AgentToolCtx["rulesAsk"],
 *   emit: ((ev: any) => void) | null, chat?: boolean, settled?: () => Promise<McpContext>, listed?: (names: string[]) => void,
 *   hookAnswer?: ((event: string, payload: any, o?: { signal?: AbortSignal | null, holding?: (() => number) | null, sent?: Promise<boolean> | null }) => Promise<object>) | null, hookFault?: ((why: string) => void) | null,
 *   hookFor?: ((payload: any) => McpContext | null) | null, hookTool?: ((event: string, body: any) => object) | null }} McpContext
 */
/**
 * What Filament's server answered a session's own address as its agent listed it (McpContext `opened`): `initialize`'s
 * result and the `tools/list` answer's tools, each the newest, as they went out; either missing until it was asked.
 * @typedef {{ initialize?: any, tools?: any[] }} McpOpened
 */
/**
 * Filament's own tools for a coding agent's session, one list and one way to call them for every bridge — over
 * Filament's MCP server, or as Cursor SDK's custom tools: memory's while its tools are on (`memoryOn`), the task graph's
 * `tasks` while the session has it. `has` says whether a tool is one of them; `call` runs one, its refusals in words — a picture beside its words in `media` (the browser's screenshot).
 * `tail`: what the turn of the agent that made a call owes the end of its answer (agent/tool-tail.js), taken as the
 * answer goes — any of Filament's server's answers, its own tools', its hands', its door's: "" where none is; each owed
 * word said once `sent` says the answer reached the agent, within `room` bytes, the rest owed to its next.
 * @typedef {{
 *   memoryOn: () => boolean,
 *   list: (ctx: AgentToolCtx) => { name: string, description: string, inputSchema: any }[],
 *   has: (name: string) => boolean,
 *   call: (name: string, args: any, ctx: AgentToolCtx) => Promise<{ text: string, isError?: boolean, media?: any[] }>,
 *   tail?: (name: string, ctx: AgentToolCtx, o: { sent: Promise<boolean>, room?: number | null }) => Promise<string>,
 * }} AgentTools
 */
/**
 * An agent's own words for one model it lists (HarnessV3-ACP AF2): its name for it, and its description.
 * @typedef {{ label?: string, note?: string }} ModelLabel
 */
/**
 * A way an agent signs in (HarnessV3-ACP AC3-7), as its bridge names it: a program run in a terminal (its file, its
 * arguments and its whole environment, the account's folder in it), a page in the browser that `signIn` opens — or that
 * the agent opens itself (an ACP agent's own, `authenticate`) —, or a key the person pastes (the review of 11-10), its
 * field named by `label`: kept in the account's environment as `variable` where the agent reads it from one, else handed
 * to `signIn`, which gives it to the agent (Codex's OpenAI API key). A page's way that finishes from a browser on
 * another computer than Filament's says `far` (Codex's code): the command line offers it first where no page comes back.
 * @typedef {{ id: string, name: string, description: string, kind: "terminal", command: string, args: string[],
 *   env: Record<string, unknown> } | { id: string, name: string, description: string, kind: "browser", far?: boolean }
 *   | { id: string, name: string, description: string, kind: "key", label: string, variable?: string }} SignInWay
 */
/**
 * A destination that answers a shaped request. `open` sends it and resolves with the response and the cleanup that
 * releases whatever the send held; `url` and `notes` when the destination chose them itself (Qoder signs its own
 * URL; another machine's Filament takes the wire's own path there, `format`). `unreachable(e)` is the sentence for a
 * connection failure and whether the next candidate may try after it.
 * @typedef {{
 *   open: (req: {
 *     url: string,
 *     headers: Record<string, string>,
 *     bodyString: string,
 *     body: any,
 *     inspectPrompt?: (payload: any, json: string, wire?: string) => void,
 *     modelId: string,
 *     format?: "anthropic" | "openai",
 *     signal?: AbortSignal,
 *   }) => Promise<{ res: any, cleanup: () => void, url?: string, notes?: string[] }>,
 *   unreachable: (e: any) => { message: string, retryable: boolean },
 * }} RequestAnswerer
 */
/**
 * Where a request goes: one object per upstream from `deps.destination(upstream)`. Exactly one of `agent` and
 * `answers` is set. A destination that RUNS TURNS (an ACP agent, Codex, the Cursor SDK) has session semantics —
 * permissions, MCP servers, modes — and reports its work as events the application renders; one that ANSWERS REQUESTS
 * (an HTTP provider, Qoder) takes the shaped request and returns a response stream the dispatch stage judges and
 * delivers. `label` is how a sentence names it; `transport` is what a record's `url` says when the request has no URL.
 * @typedef {{
 *   id: string,
 *   type: string,
 *   label: string,
 *   transport: string | null,
 *   agent: AgentBridge | null,
 *   answers: RequestAnswerer | null,
 *   listModels: (opts?: { force?: boolean }) => Promise<{ names: string[], labels?: Record<string, ModelLabel>,
 *     caps?: Record<string, import("./routing.js").DiscoveredCaps>, source: string, error?: string, cached?: string[], keyed?: string[],
 *     keyNote?: string }>,
 *   test: () => Promise<{ ok: boolean, status?: number, ms?: number, error?: string, [k: string]: any }>,
 * }} Destination
 */
/**
 * What keeps a secret's card's value where it goes (app/secret-asks.js): the code that asked gives it with the card
 * (adapters/agents/asks.js `keepOn`), and the run log hands it what the person typed (services/runs.js `keep`) — never
 * the agent. It comes to kept (the card settles) or not, with why in Filament's words, never a value nor an error's
 * text (the card stays up to type again); `works`: whether it was seen to work there, null where nothing could try it.
 * `signal`: the card's wait ended while it worked (a stop, the run's end), and its agent was told nothing was kept — so
 * nothing is: what it had not kept yet it keeps no more, and a sign-in it started it cancels, which puts back the key
 * before it.
 * @typedef {{ kept: true, works: boolean | null, said: string } | { kept: false, said: string }} KeepOutcome
 * @typedef {(value: string, signal: AbortSignal) => Promise<KeepOutcome>} SecretKeeper
 */
export {};
