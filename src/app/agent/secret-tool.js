// @ts-check
// The agent's secret (t-secret-card; the owner's of 11-28: "filament can show this card asking for input of stuff that
// is not supposed to be seen by llm agent ... and it goes to relevant place where it is suppsed to be"): a card in the
// chat that asks the person for an API key, a token or an app's secret, where Filament says where it goes, and what
// they type goes there alone — never to the agent, its model, the run's events or the record. The agent hears only
// whether it was kept and works (app/secret-asks.js). Offered where come_back is — a harness chat's own agent, the
// loop's and a coding agent's (agent-tools.js) — and listed whatever the chat's state: a call where no page can answer
// is refused in words.

export const SECRET = "secret";
/** A call where the agent has no card to ask on: a sub-agent's, a fork's, or the chat's switch off. */
export const SECRET_OFF = "Not asked: only a chat's own agent asks the person for a secret, on its chat's card. Tell the person what you need and where it goes; they can set it themselves (Settings › Providers, Settings › Coding agents, the app's Secrets…, or Settings › Agent loop › Variables passed to commands).";
/** What a coding agent's call answers where the chat's switch is off (its Tools card): its session keeps the tool listed. */
export const SECRET_SWITCHED_OFF = "Not asked: this chat's switch for asking for secrets is off (its Tools card). Tell the person what you need and where it goes; they can set it themselves.";
/** The places a secret may go. */
export const SECRET_PLACES = Object.freeze(["provider", "agent", "app", "command"]);

const FIELDS = Object.freeze({
  for: Object.freeze({ type: "string", enum: SECRET_PLACES, description: "Where it goes: provider, an API key of a provider in Settings › Providers; agent, a coding agent's sign-in key; app, a secret one of the Space's apps names; command, a variable the commands Filament runs get in their environment." }),
  id: Object.freeze({ type: "string", description: "Which one: the provider's id or the coding agent's (as Filament lists them), the app's name, or command's variable (OPENAI_API_KEY)." }),
  name: Object.freeze({ type: "string", description: "app: the secret's name, as the app names it. agent: the sign-in way, where it has more than one key way." }),
  why: Object.freeze({ type: "string", description: "What it is for, in a sentence the person reads on the card." }),
});

export const SECRET_TOOL = Object.freeze({
  name: SECRET,
  description:
    "Ask the person for a secret (an API key, a token, an app's secret, a variable a command needs) on a card that keeps it where it belongs, so that you and every model never see it. Filament says on the card where it goes, and you hear only whether it was kept and works. Never ask for a secret in chat, nor have one put in a file or a command: ask with this. One card at a time. After the person's Not now, don't ask for that one again this turn.",
  input_schema: Object.freeze({ type: "object", required: ["for", "id", "why"], properties: FIELDS }),
});

/**
 * The same served to a coding agent (agent-tools.js): a call holds only within its client's patience, so `ask` alone,
 * the number of the card it asked, goes on waiting, as Filament's served ask does (held-asks.js).
 */
export const SECRET_OWN_TOOL = Object.freeze({
  name: SECRET,
  description: `${SECRET_TOOL.description} A call holds within your client's patience: ask alone, the number of a card you asked, goes on waiting.`,
  input_schema: Object.freeze({
    type: "object",
    properties: Object.freeze({ ...FIELDS, ask: Object.freeze({ type: "integer", minimum: 1, description: "Alone: the number of a card you asked, to go on waiting for it." }) }),
  }),
});

/** The most of the agent's words on why it asks that are read. */
const WHY_CHARS = 500;
/** The longest id or name read. */
const NAME_CHARS = 200;

/**
 * @typedef {{ for: "provider" | "agent" | "app" | "command", id: string, name: string | null, why: string }} SecretWant
 *   what a call asks for, read: where, which one, the app's secret or the agent's way, and why
 */

/**
 * A secret call read the one way both seats read it, or why it does not read.
 * @param {any} input @returns {{ ok: true, want: SecretWant } | { ok: false, error: string }}
 */
export function secretWantOf(input) {
  const place = String(input?.for ?? "").trim();
  if (!SECRET_PLACES.includes(place)) return { ok: false, error: `for is where the secret goes: ${SECRET_PLACES.join(", ")}` };
  const id = String(input?.id ?? "").trim().slice(0, NAME_CHARS);
  if (!id) return { ok: false, error: `id is required: ${place === "app" ? "the app's name" : place === "command" ? "the variable's name" : `the ${place === "provider" ? "provider's" : "coding agent's"} id, as Filament lists it`}` };
  const name = String(input?.name ?? "").trim().slice(0, NAME_CHARS);
  const why = String(input?.why ?? "").replace(/\s+/g, " ").trim().slice(0, WHY_CHARS);
  if (!why) return { ok: false, error: "why is required: what it is for, in a sentence the person reads on the card" };
  return { ok: true, want: { for: /** @type {SecretWant["for"]} */ (place), id, name: name || null, why } };
}

/**
 * A coding agent's call read (`SECRET_OWN_TOOL`): a new card's ask, or `ask` alone, the number of the card it waits on
 * again.
 * @param {any} input @returns {{ ok: true, q: any, n: null } | { ok: true, q: null, n: number } | { ok: false, error: string }}
 */
export function secretOwnOf(input) {
  if (input?.ask != null) {
    if (input?.for != null || input?.id != null || input?.why != null) return { ok: false, error: "ask goes alone, to go on waiting for a card you asked — a new card takes for, id and why" };
    return { ok: true, q: null, n: Math.floor(Number(input.ask)) || 0 };
  }
  return { ok: true, q: input ?? {}, n: null };
}
