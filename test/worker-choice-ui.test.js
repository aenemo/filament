// @ts-check
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { chromePage, chromeSkip } from "./helpers/chrome-page.js";

const PAGE = `<!doctype html><html class="theme-zai-dark"><meta charset="utf-8">
<link rel="stylesheet" href="/ui/harness/zc.css">
<link rel="stylesheet" href="/ui/harness.css">
<link rel="stylesheet" href="/ui/harness/instruments.css">
<link rel="stylesheet" href="/ui/harness/views/views.css">
<link rel="stylesheet" href="/ui/harness/aqua.css">
<body class="harness"><main class="composer-asks"></main>
<script type="module">
  import { createWorkerDock } from "/ui/harness/conversation/worker-choice.js";
  const original = { chainId: "c1", id: "wc_one", description: "Check the account picker", kind: "reviewer",
    model: "codex/gpt-6", account: "Personal", upstream: "personal", state: "waiting" };
  const signed = { identity: { email: "worker@example.com" } };
  const family = (upstream, id) => ({ upstream, id, codingAgent: upstream !== "local", kind: "model", members: [{ id }] });
  const families = [family("personal", original.model), family("work", "work/gpt-6"), family("local", "reader")];
  const calls = window.calls = [];
  const $ = window.$ = s => document.querySelector(s);
  window.reset = () => {
    window.people = [{ type: "codex", upstream: "personal", label: "Personal", workerHistory: "blocked", account: signed }];
    window.rows = [{...original}];
    window.calls.length = 0;
    window.delay = false;
    window.dismiss = false;
    window.bad = false;
    window.newer = false;
    window.refuse = false;
    window.signed = signed;
    window.toasts = [];
    const dock = window.dock = createWorkerDock({
      families: () => families, accounts: () => people, toast: t => toasts.push(t), focus() {},
      refresh: async () => paint(),
      check: async r => { calls.push("check " + r.upstream); r.account = { signedOut: true }; paint(); },
      add(r) {
        calls.push("add " + r.upstream);
        people.push({ type: "codex", upstream: "work", workerHistory: "separate", workerFor: r.upstream, label: "Workers" });
        paint();
      },
      signIn(id) { calls.push("sign in " + id); },
      share: async r => {
        calls.push("review " + r.upstream);
        if (!dismiss) r.workerHistory = "shared";
        paint();
      },
      async call(url, init) {
        if (init) {
          calls.push([url, init.body]);
          if (refuse) throw Object.assign(new Error("Sign in again"), { status: 409 });
          const [choice] = rows;
          rows = [];
          return { choice: { ...choice, account: "Workers", model: init.body.model } };
        }
        const model = new URL(url, location.href).searchParams.get("model");
        const upstream = families.find(f => f.id === model).upstream;
        const r = people.find(p => p.upstream === upstream);
        if (delay) await new Promise(resolve => window.resume = resolve);
        return { target: { model, upstream, chatChanged: newer, account: r?.label || "Local",
          history: bad ? "shared" : r?.workerHistory || null, version: "reviewed-" + model } };
      }
    });
    const paint = window.paint = () => dock.paint(rows);
    $("main").replaceChildren(dock.el);
    paint();
  };
  window.choose = key => $('input[value=' + key + ']').click();
  window.act = () => $('.is-primary').click();
  reset();
</script>`;

describe("worker history in Chrome", { skip: chromeSkip }, () => {
  const { page, press, send } = chromePage(PAGE, "!!window.dock");
  test("closing sign-in leaves the separate profile available and starting twice runs one worker", async () => {
    await page("reset(); act(); act();");
    assert.deepEqual(await page("calls"), ["add personal", "sign in work"]);
    await page("people[1].account = signed; people[1].workerReady = true; paint()");
    assert.equal(await page("$('.is-primary').textContent"), "Start Reviewer");
    assert.equal(await page("calls.length"), 2);
    assert.match(await page("$('.worker-note').textContent"), /Workers.*work\/gpt-6/);
    await page("act(); act()");
    assert.deepEqual(await page("calls.slice(2)"), [["/sessions/c1/worker-choices/wc_one",
      { answer: "start", model: "work/gpt-6", version: "reviewed-work/gpt-6" }]]);
    assert.equal(await page("$('.worker-dock').classList.contains('hidden')"), true);
    assert.match(await page("toasts[0]"), /started on Workers/);
  });

  test("the default Codex account has a readable label", async () => {
    await page("reset(); rows[0].account = 'Codex'; rows[0].id = 'wc_default'; paint()");
    assert.equal(await page("$('.worker-option:nth-child(2) strong').textContent"), "Use this Codex profile");
  });

  test("sharing requires review, then an independent start on that account", async () => {
    await page("reset(); choose('share'); dismiss = true; act()");
    assert.deepEqual(await page("calls"), ["review personal"]);
    assert.equal(await page("$('.is-primary').textContent"), "Review sharing…");
    await page("dismiss = false; act()");
    assert.deepEqual(await page("calls"), ["review personal", "review personal"]);
    assert.match(await page("$('.worker-note').textContent"), /Recents/);
    await page("act()");
    assert.equal(await page("calls[2][1].model"), "codex/gpt-6");
  });

  test("models from an account still loading stay out of the alternative picker", async () => {
    await page("reset(); choose('other')");
    assert.deepEqual(await page("Array.from($('.worker-card select').options, o => o.value)"), ["reader"]);
    await page("people.push({ type: 'claude', upstream: 'work', here: false }); paint()");
    assert.deepEqual(await page("Array.from($('.worker-card select').options, o => o.value)"), ["reader"]);
  });

  test("a separate account with the right name is never chosen as the private default by its name", async () => {
    await page("reset(); people.push({ type: 'codex', upstream: 'work', workerHistory: 'separate', label: 'Workers', account: signed }); paint()");
    assert.equal(await page("$('.is-primary').textContent"), "Set up private workers…");
    await page("choose('other')");
    assert.deepEqual(await page("Array.from($('.worker-card select').options, o => o.value)"), ["work/gpt-6", "reader"]);
  });

  test("a linked worker signed into a different account cannot be the private default", async () => {
    await page("reset(); act(); people[1].account = signed; people[1].workerReady = false; paint()");
    assert.equal(await page("$('.is-primary').textContent"), "Sign in to Workers");
    assert.match(await page("$('.worker-note').textContent"), /same Codex account/);
    await page("people[1].workerReady = true; paint()");
    assert.equal(await page("$('.is-primary').textContent"), "Start Reviewer");
  });

  test("a separate profile with no models can refresh and sign in from the card", async () => {
    await page("reset(); act(); people[1].upstream = 'new'; people[1].account = signed; people[1].workerReady = true; paint(); act()");
    assert.deepEqual(await page("calls"), ["add personal", "check new"]);
    assert.equal(await page("$('.is-primary').textContent"), "Sign in to Workers");
    await page("act()");
    assert.equal(await page("calls.at(-1)"), "sign in new");
  });

  test("newer messages are disclosed and an expired login can be fixed without another launch", async () => {
    await page("reset(); act(); newer = true; people[1].account = signed; people[1].workerReady = true; paint()");
    assert.match(await page("$('.worker-note').textContent"), /newer messages/);
    await page("refuse = true; act()");
    assert.match(await page("toasts.at(-1)"), /Sign in again/);
    assert.equal(await page("$('.is-primary').textContent"), "Sign in to Workers");
    assert.equal(await page("calls.filter(Array.isArray).length"), 1);
  });

  test("a late preview cannot replace a new choice or let a shared profile run as private", async () => {
    await page("reset(); delay = true; choose('other'); delay = false; choose('private'); resume()");
    assert.equal(await page("$('.is-primary').textContent"), "Set up private workers…");
    await page("act(); bad = true; people[1].account = signed; people[1].workerReady = true; paint()");
    assert.equal(await page("$('.is-primary').textContent"), "Check again");
    assert.match(await page("$('.worker-note').textContent"), /account changed/i);
    await page("bad = false; choose('other');");
    assert.equal(await page("$('.worker-card select').value"), "reader");
    await page("act()");
    assert.deepEqual(await page("calls.at(-1)[1]"), { answer: "start", model: "reader", version: "reviewed-reader" });
  });

  test("Escape collapses and Enter reopens the intended worker after a refresh", async () => {
    await page("reset(); rows.push({...rows[0], id: 'wc_two'}); paint(); dock.show('wc_two')");
    assert.equal(await page("document.activeElement.name"), "wc_two");
    for (const type of ["rawKeyDown", "keyUp"])
      await send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    assert.equal(await page("paint(); document.activeElement.className"), "worker-reopen");
    await press("Enter");
    assert.equal(await page("document.activeElement.name"), "wc_two");
    await page("$('.worker-body:not(.hidden) .worker-actions button').click()");
    assert.deepEqual(await page("calls"), [["/sessions/c1/worker-choices/wc_two", { answer: "cancel" }]]);
  });

  test("long account and worker names fit a narrow chat and a pause prevents starting", async () => {
    await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 740, deviceScaleFactor: 1, mobile: false });
    await page("reset(); rows[0].account = 'Long'.repeat(30); rows[0].state = 'paused'; paint()");
    assert.equal(await page("$('.is-primary').disabled"), true);
    assert.equal(await page("$('.worker-card').scrollWidth <= $('.worker-card').clientWidth"), true);
    await page("rows[0].state = 'waiting'; paint(); choose('other')");
    assert.equal(await page("$('.is-primary').disabled"), false);
    assert.equal(await page("$('.worker-card').scrollWidth <= $('.worker-card').clientWidth"), true);
    assert.equal(await page("$('.is-primary').getBoundingClientRect().width > 270"), true);
  });
});
