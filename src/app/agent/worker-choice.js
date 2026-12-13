// @ts-check
import { randomBytes } from "node:crypto";

/** @typedef {{ upstream: string, account: string, key: () => string, current: () => boolean, history: () => Promise<string>, check: () => Promise<void> }} WorkerProfile */
/** @typedef {{ upstream: string, model: string, profile: string | null, inherited: boolean }} WorkerPin */
/** @typedef {{ upstream: string, pin: WorkerPin, verify: () => void }} WorkerReservation */
/** @typedef {{ description: string, kind: string, model: string, upstream: string, account: string, writes?: boolean }} WorkerTarget */
/** @typedef {WorkerTarget & { id: string, chainId: string, at: number, until: number | null, state: "waiting" | "paused" | "checking" | "started" | "expired" | "cancelled" | "failed", agent?: string, error?: string }} WorkerChoice */
/** @typedef {() => { ok: true, id: string } | { ok: false, error: string }} Start */
/** @typedef {{ chainId: string, runId: string | null, view: WorkerTarget, ms: number | null, prepare: (model: string) => Promise<Start>, release?: () => void }} Offer */
/** @typedef {{ card: WorkerChoice, spec: Offer | null, remaining: number | null, generation: number, done: Promise<void>, settle: () => void }} Entry */

/** @param {{ now: () => number, later: (fn: () => void, ms: number) => void, publish: (card: WorkerChoice) => void, tell?: (card: WorkerChoice) => void }} deps */
export function createWorkerChoices({ now, later, publish, tell }) {
  /** @type {Map<string, Entry[]>} */
  const chats = new Map();
  const rows = (/** @type {string} */ id) => chats.get(id) ?? [];
  const closed = { ok: /** @type {const} */ (false), error: "This worker choice is no longer waiting." };

  /** @param {Entry} entry @param {"started" | "expired" | "cancelled" | "failed"} state */
  function finish(entry, state, quiet = false) {
    const { card, spec } = entry;
    if (!spec) return;
    entry.spec = null;
    card.state = state;
    entry.settle();
    spec.release?.();
    if (!quiet) {
      publish({ ...card });
      if (spec.runId) tell?.({ ...card });
    }
  }

  /** @param {Entry} entry */
  function arm(entry) {
    const { remaining, generation, card } = entry;
    if (remaining == null) return;
    card.until = now() + remaining;
    later(() => {
      if (entry.generation === generation) finish(entry, "expired");
    }, remaining);
  }

  /** @param {string} chainId @param {string} runId @param {boolean} paused */
  function pause(chainId, runId, paused) {
    for (const entry of rows(chainId)) {
      const { card, spec } = entry;
      if (spec?.runId !== runId || (card.state === "paused") === paused) continue;
      entry.generation++;
      if (paused) {
        if (card.until != null && card.until <= now()) {
          finish(entry, "expired");
          continue;
        }
        entry.remaining = card.until == null ? null : card.until - now();
        card.until = null;
        card.state = "paused";
      } else {
        card.state = "waiting";
        arm(entry);
      }
      publish({ ...card });
    }
  }

  /** @param {Offer} spec */
  function offer(spec) {
    const { chainId, ms, view } = spec;
    const at = now();
    const id = `wc_${randomBytes(8).toString("hex")}`;
    let settle = () => {};
    /** @type {Promise<void>} */
    const done = new Promise((resolve) => { settle = resolve; });
    /** @type {Entry} */
    const entry = { card: { ...view, id, chainId, at, until: null, state: "waiting" }, spec, remaining: ms, generation: 0, done, settle };
    const list = rows(chainId);
    chats.set(chainId, [...list.filter((e, i) => e.spec || i >= list.length - 15), entry]);
    arm(entry);
    publish({ ...entry.card });
    return { ...entry.card };
  }

  /** @param {string} chainId @param {string} id @param {string | null} model */
  async function answer(chainId, id, model) {
    const entry = rows(chainId).find((e) => e.card.id === id);
    if (!entry?.spec) return closed;
    const { card, spec } = entry;
    if (card.until != null && now() >= card.until) {
      finish(entry, "expired");
      return closed;
    }
    if (model == null) {
      finish(entry, "cancelled");
    } else {
      if (card.state !== "waiting") return closed;
      const generation = entry.generation;
      card.state = "checking";
      publish({ ...card });
      try {
        const start = await spec.prepare(model);
        if (!entry.spec || generation !== entry.generation) return closed;
        if (card.until != null && now() >= card.until) {
          finish(entry, "expired");
          return closed;
        }
        const result = start();
        if (!result.ok) throw new Error(result.error);
        card.agent = result.id;
        card.model = model;
        finish(entry, "started");
      } catch (e) {
        if (!entry.spec || generation !== entry.generation) return closed;
        card.error = e instanceof Error ? e.message : "Could not start this worker.";
        finish(entry, "failed");
        return { ok: /** @type {const} */ (false), error: card.error };
      }
    }
    return { ok: /** @type {const} */ (true), choice: { ...card } };
  }

  /** @param {string} chainId */
  function drop(chainId) {
    for (const entry of rows(chainId)) finish(entry, "cancelled", true);
    chats.delete(chainId);
  }

  return {
    offer,
    answer,
    pause,
    drop,
    list: (/** @type {string} */ chainId) => rows(chainId).map((e) => ({ ...e.card })),
    /** @param {string} chainId @param {string} runId */
    owed: (chainId, runId) => rows(chainId).find((e) => e.spec?.runId === runId)?.done ?? null,
    /** @param {string} chainId @param {string | null} runId */
    stop(chainId, runId) {
      for (const e of rows(chainId)) if (e.spec?.runId && (runId == null || e.spec.runId === runId)) finish(e, "cancelled");
    },
    close() {
      for (const id of chats.keys()) drop(id);
    },
  };
}
