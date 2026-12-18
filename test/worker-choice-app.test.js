// @ts-check
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fakeUpstream, FIXTURES, startApp } from "./helpers/app.js";
import { chromePage, chromeSkip } from "./helpers/chrome-page.js";
import { until } from "./helpers/wait.js";
import { NODE } from "./helpers/runtime.js";

describe("worker decisions through the chat page", { skip: chromeSkip }, () => {
  const { page, send, type } = chromePage("<!doctype html><body>Ready</body>", "document.body?.innerText === 'Ready'");
  /** @param {string} expression @param {string} what */
  const visible = (expression, what) => until(() => page(expression).catch(() => false), what);

  test("Agents keeps a cancelled brief and a reload restores the exact worker awaiting confirmation", async (t) => {
    const up = await fakeUpstream(() => undefined);
    t.after(() => up.close());
    const shim = await startApp({
      configure(cfg, { dataDir }) {
        cfg.upstreams = [
          { id: "codex", name: "Codex", type: "codex", enabled: true, acp: {
            command: NODE, args: [join(FIXTURES, "fake-codex-app-server.mjs")],
            cwdDefault: dataDir, env: { CODEX_HOME: join(dataDir, "personal") },
          } },
          { id: "m", name: "Test", type: "anthropic", baseUrl: up.url, apiKey: "test", enabled: true },
        ];
        cfg.routes = [
          { match: "codex/*", upstream: "codex", upstreamModel: "{1}", enabled: true },
          { match: "brain-model", upstream: "m", upstreamModel: "brain-model", enabled: true },
        ];
        cfg.agentLoop = { enabled: true, permissions: "edit", roots: [dataDir], readerModel: "" };
      },
    });
    t.after(() => shim.stop());
    const session = await shim.api("/api/sessions", { method: "POST", body: {
      cwd: shim.dataDir, model: "brain-model", preset: "plain", settings: { subagents: { pool: [{ model: "codex/gpt-6-astra" }] } },
    } });
    assert.equal(session.status, 200);
    const { id } = await session.json();
    const read = async (/** @type {string} */ path) => (await shim.api("/api/sessions/" + id + "/" + path)).json();
    const agents = "document.querySelector('.sd-task')";
    const card = "document.querySelector('.worker-card')";
    const submit = async () => {
      await visible("document.querySelector('.sd-send')?.disabled === false", "Send ready");
      await page("document.querySelector('.sd-send').click()");
      await visible(card + "?.offsetWidth", "worker card");
      const { choices } = await read("worker-choices");
      const choice = choices.at(-1);
      assert.equal(choice.state, "waiting");
      await visible("document.activeElement.name === " + JSON.stringify(choice.id), "worker keyboard focus");
      return choice.id;
    };
    await send("Page.navigate", { url: shim.url + "/ui/harness.html#/task/" + id + "/side" });
    await visible(agents + "?.offsetWidth && document.readyState === 'complete'", "Agents");
    await page(agents + ".focus()");
    const prompt = "Review the build file";
    await type(prompt);
    const cancelled = await submit();
    await page("document.querySelector('.worker-actions button').click()");
    await visible("!" + card, "cancelled request removed");
    await page("location.hash = '#/task/" + id + "/side'");
    await visible(agents + "?.offsetWidth", "Agents after cancellation");
    assert.equal(await page(agents + ".value"), prompt);
    const pending = await submit();
    assert.notEqual(pending, cancelled);

    await page("window.beforeReload = true");
    await send("Page.reload", { ignoreCache: true });
    await visible("!window.beforeReload && document.querySelector('.worker-card input')?.name === " + JSON.stringify(pending), "same request after reload");
    await page("document.querySelector('.worker-card input[value=other]').click()");
    const button = "document.querySelector('.worker-card .is-primary')";
    await visible(button + ".textContent === 'Start Reviewer'", "confirmed model preview");
    assert.match(await page("document.querySelector('.worker-note').innerText"), /brain-model/);
    await page(button + ".click()");
    await visible("!" + card, "started request removed");
    const { choices } = await read("worker-choices");
    const { subagents } = await read("subagents");
    assert.deepEqual(choices.map((/** @type {any} */ c) => [c.id, c.state]), [[cancelled, "cancelled"], [pending, "started"]]);
    assert.equal(subagents.length, 1);
    assert.deepEqual([subagents[0].id, subagents[0].model], [choices[1].agent, "brain-model"]);
  });
});
