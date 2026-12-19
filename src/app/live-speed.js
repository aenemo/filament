// @ts-check
// A running turn's speed, for the composer's gauge (the owner's of 12-19: "the tps showing inside the tray widget seems
// more accurate … composer pill showing totally wrong one and is not updating"): the figure the tray reads, one source
// for both — the model call in flight's own speed while it was writing (services/records.js `writingRate`), said on the
// run of the turn it is for as the call's progress is said: a loop's call on its turn's run (`agentOf`), a coding
// agent's turn record on its own. Its progress comes once a second at most, while the call streams; each figure is said,
// the same as the last or not, so the gauge knows the model still writes.

/**
 * @param {{ getRun: (id: string) => { endedAt?: number | null } | null }} runs  the run log
 * @param {{ publish: (topic: string, payload: any) => void }} events  the bus a run's events go on
 * @returns {(ev: any) => void}  what hears the records' events
 */
export function speedOnRuns(runs, events) {
  return (ev) => {
    const rec = ev?.record;
    if (ev?.type !== "progress" || !rec || !(Number(ev.tps) > 0)) return;
    const id = String(rec.agentOf || rec.id || "");
    // Never a run of its own for a request no turn runs: only one that is open hears it.
    const run = id ? runs.getRun(id) : null;
    if (!run || run.endedAt != null) return;
    events.publish(`run:${id}`, { type: "speed", tps: Math.round(Number(ev.tps) * 10) / 10 });
  };
}
