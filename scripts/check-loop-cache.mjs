// @ts-check
// Paid release check. Never read the person's profile or save the credential in the scratch server.
const [live, model, ...other] = process.argv.slice(2);
const retry = other.length === 1 && other[0] === "--retry";
const key = process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
process.env.FILAMENT_TELEMETRY = "0";

if (live !== "--live" || !/^claude-[a-z0-9.-]+$/.test(model || "") || (other.length && !retry) || !key) {
  console.error("Requires ANTHROPIC_API_KEY and an explicit paid run with node scripts/check-loop-cache.mjs --live <claude-model> [--retry]");
  process.exitCode = 2;
} else {
  const { cacheProbe, ProbeError } = await import("../test/helpers/cache-probe.js");
  try {
    await cacheProbe(model, async (body, headers) => {
      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(90_000),
        headers: {
          "content-type": "application/json", "x-api-key": key,
          "anthropic-version": headers["anthropic-version"] || "2023-06-01",
          ...(headers["anthropic-beta"] && { "anthropic-beta": headers["anthropic-beta"] }),
        },
        body: JSON.stringify({ ...body, stream: false }),
      });
      return { status: response.status, json: await response.json().catch(() => null) };
    }, row => console.log(JSON.stringify(row)), { retry });
    console.log(retry ? "Passed. The provider accepted the in-turn retry without the rejected reasoning." : "Passed. The next turn read the full cached prefix after a fold and restart.");
  } catch (e) {
    console.error(e instanceof ProbeError ? e.message : "Check failed. Verify the transport and local setup.");
    process.exitCode = 1;
  }
}
