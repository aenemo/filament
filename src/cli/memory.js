// @ts-check
import { CliError } from "./client.js";
import { askYes } from "./ask.js";

/** @param {any} models */
export function learningWords(models) {
  const saved = models.summarizer;
  if (models.enabled === false) return `Memory is off. Your saved learning choice is ${saved || "automatic"}.`;
  if (saved === "off") return "Learning is off. Chat history remains available.";
  if (saved && saved !== "auto") return models.now
    ? `Memory learns with ${models.now}.`
    : `Learning paused for ${saved}. ${models.whyNone || "The model is unavailable."} Your choice is saved.`;
  return models.now
    ? `Automatic learning uses eligible providers for each chat. Outside a chat, Memory uses ${models.now}.`
    : `Automatic learning has no model yet. ${models.whyNone || "Run filament memory models to see your choices."}`;
}

/** @param {any} client */
export async function learningModels(client) {
  const result = await client.get("/models?all=1&memory=1");
  return (result.models || []).flatMap((/** @type {any} */ m) => m.memory ? [{ id: m.id, ...m.memory }] : []);
}

/** @param {any} model */
export function modelWords(model) {
  const quota = model.agents.length ? ` Uses ${model.agents.join(", ")} quota and may incur charges.`
    : model.kind === "local-provider" && model.destinations.length === 1 ? " Local server." : " Provider charges may apply.";
  return `${model.id} sends chat text to ${model.destinations.join(", ")}.${quota}`;
}

/** @param {import("./flows.js").Ctx} ctx @param {string} name */
export async function setLearningModel({ client, term, out, flags }, name) {
  const body = { summarizer: name };
  if (name !== "off" && name !== "auto") {
    const { target } = await client.get(`/memory/models?preview=${encodeURIComponent(name)}`);
    if (!target?.destinations?.length || target.problem)
      throw new CliError(target?.problem || "Cannot verify this model’s destination. Check the running Filament version.");
    if ((target.agents.length || target.destinations.length > 1) && flags.yes !== true) {
      const review = { id: name, ...target };
      if (!term.tty || flags.json === true) {
        out(flags.json === true ? JSON.stringify({ needsPerson: true, ...review })
          : modelWords(review) + " Run again with --yes to approve this use.");
        return null;
      }
      out(modelWords(review));
      if (!await askYes(term, "Use this model for Memory?", { fallback: false })) return null;
    }
    body.reviewed = target;
  }
  const { models, enabled } = await client.post("/memory/models", body);
  return { ...models, enabled };
}
