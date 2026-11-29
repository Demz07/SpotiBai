const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const source = fs.readFileSync(path.join(ROOT, "js/install.js"), "utf8");
const tick = () => new Promise((resolve) => setImmediate(resolve));

async function setup(t, options = {}) {
  const dom = new JSDOM(html, {
    url: options.url || "https://spotibai.test/SpotiBai/",
    runScripts: "outside-only",
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  const calls = [];
  const listeners = [];
  const workerEvents = {};
  const media = { matches: !!options.standalone, addEventListener(event, fn) { listeners.push(fn); } };
  if (options.iosStandalone) Object.defineProperty(w.navigator, "standalone", { value: true });
  w.matchMedia = () => media;
  if (options.ua) Object.defineProperty(w.navigator, "userAgent", { value: options.ua });
  if (options.worker !== false) Object.defineProperty(w.navigator, "serviceWorker", {
    value: {
      controller: options.controlled ? {} : null,
      addEventListener(type, fn) { workerEvents[type] = fn; },
      register(url, config) {
        calls.push({ url, config });
        return options.workerError ? Promise.reject(new Error("offline")) : Promise.resolve({ active: true });
      },
      ready: Promise.resolve({ active: true }),
    },
  });
  if (options.late) await tick();
  vm.runInContext(source, dom.getInternalVMContext());
  const el = (id) => w.document.getElementById(id);
  const offer = (outcome = "accepted", promptError = false) => {
    const event = new w.Event("beforeinstallprompt", { cancelable: true });
    event.count = 0;
    event.prompt = () => {
      event.count++;
      return promptError ? Promise.reject(new Error("blocked")) : Promise.resolve();
    };
    event.userChoice = Promise.resolve({ outcome });
    w.dispatchEvent(event);
    return event;
  };
  return { w, el, calls, offer, media, listeners, workerEvents };
}

test("captures early install event, registers worker before UI/player boot, prompts only on click", async (t) => {
  const { w, el, calls, offer } = await setup(t);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "sw.js");
  assert.equal(calls[0].config.updateViaCache, "none");
  const event = offer();
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.count, 0);
  await tick();
  assert.equal(el("install-app").textContent, "Install app");
  el("install-app").click();
  assert.equal(event.count, 1, "prompt called in click handler, without awaiting another task");
  await tick();
  assert.match(el("install-status").textContent, /not confirmed yet/);
  assert.equal(el("install-confirm").disabled, true);
  w.dispatchEvent(new w.Event("appinstalled"));
  assert.equal(el("install-app").hidden, true);
  assert.equal(el("install-dialog").open, false);
  assert.equal(el("install-app").disabled, true);
  assert.match(el("install-status").textContent, /confirmed by your browser/);
});

test("missing browser prompt opens honest help and never invents an install", async (t) => {
  const { el } = await setup(t);
  await tick();
  el("install-app").click();
  assert.equal(el("install-dialog").open, true);
  assert.equal(el("install-confirm").disabled, true);
  assert.match(el("install-status").textContent, /has not provided/);
  assert.match(el("install-guidance").textContent, /cannot turn that into a packaged native app/);
  el("install-dismiss").click();
  assert.equal(el("install-dialog").open, false);
});

test("dismissed prompt is single-use, allows a new browser eligibility event", async (t) => {
  const { el, offer } = await setup(t);
  const first = offer("dismissed");
  await tick();
  el("install-app").click();
  el("install-app").click();
  await tick();
  assert.equal(first.count, 1);
  assert.match(el("install-status").textContent, /dismissed/);
  assert.equal(el("install-confirm").disabled, true);
  const second = offer();
  assert.equal(el("install-confirm").disabled, false);
  el("install-confirm").click();
  await tick();
  assert.equal(second.count, 1);
});

test("prompt errors are visible and do not claim success", async (t) => {
  const { el, offer } = await setup(t);
  offer("accepted", true);
  await tick();
  el("install-app").click();
  await tick();
  assert.match(el("install-status").textContent, /could not open/);
  assert.match(el("install-status").textContent, /no shortcut was created/);
  assert.equal(el("install-confirm").disabled, true);
});

test("worker failure is exposed even when module loads after DOMContentLoaded", async (t) => {
  const { el, calls } = await setup(t, { late: true, workerError: true });
  await tick();
  assert.equal(calls.length, 1);
  el("install-app").click();
  assert.match(el("install-status").textContent, /offline app setup failed/);
  assert.match(el("install-checks").textContent, /worker: failed/);
});

test("insecure origin cannot register or request an app install", async (t) => {
  const { el, offer, calls } = await setup(t, { url: "http://spotibai.test/" });
  const event = offer();
  await tick();
  el("install-app").click();
  assert.equal(calls.length, 0);
  assert.equal(event.defaultPrevented, false);
  assert.equal(event.count, 0);
  assert.match(el("install-status").textContent, /requires HTTPS/);
  assert.equal(el("install-confirm").disabled, true);
});

test("localhost development worker registration is allowed", async (t) => {
  const { calls } = await setup(t, { url: "http://localhost:8000/SpotiBai/" });
  await tick();
  assert.equal(calls.length, 1);
});

test("standalone window is detected without localStorage guesses", async (t) => {
  const { el, offer } = await setup(t, { standalone: true });
  const event = offer();
  await tick();
  assert.equal(el("install-app").hidden, true);
  assert.equal(el("install-app").disabled, true);
  assert.equal(event.defaultPrevented, false);
});

test("iOS and unsupported service-worker browsers get platform guidance, not a fake prompt", async (t) => {
  const { el } = await setup(t, { ua: "iPhone AppleWebKit Mobile", worker: false });
  await tick();
  el("install-app").click();
  assert.match(el("install-guidance").textContent, /cannot provide a separate APK-style native install/);
  assert.match(el("install-checks").textContent, /worker: unsupported/);
  assert.equal(el("install-confirm").disabled, true);
});

test("embedded preview blocks installation and points to direct site", async (t) => {
  // Use a real iframe window so top !== self (Window.top is non-configurable).
  const outer = new JSDOM('<iframe></iframe>', { url: "https://spotibai.test", runScripts: "outside-only" });
  t.after(() => outer.window.close());
  const w = outer.window.document.querySelector("iframe").contentWindow;
  w.document.write(html);
  w.document.close();
  Object.defineProperty(w, "isSecureContext", { value: true });
  w.eval(source);
  await tick();
  w.SB.install.showHelp();
  assert.match(w.document.getElementById("install-status").textContent, /embedded preview/);
  assert.equal(w.document.getElementById("install-confirm").disabled, true);
});

test("manifest, icons, early loading and service-worker shell are project-path safe", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.webmanifest"), "utf8"));
  const base = "https://demz07.github.io/SpotiBai/manifest.webmanifest";
  assert.equal(new URL(manifest.id, base).pathname, "/SpotiBai/");
  assert.equal(new URL(manifest.start_url, base).pathname, "/SpotiBai/");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.prefer_related_applications, false);
  for (const icon of manifest.icons) {
    const png = fs.readFileSync(path.join(ROOT, icon.src));
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes);
  }
  assert.ok(manifest.icons.some((i) => i.sizes === "192x192" && i.purpose === "any"));
  assert.ok(manifest.icons.some((i) => i.sizes === "512x512" && i.purpose === "any"));
  assert.ok(html.indexOf('src="js/install.js"') < html.indexOf('src="js/player-loader.js"'));
  const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  const shell = sw.match(/const SHELL = (\[[\s\S]*?\]);/)[1];
  const files = JSON.parse(shell.replace(/,\s*]/, "]"));
  assert.ok(files.includes("./js/install.js"));
  for (const file of files) assert.ok(fs.existsSync(path.join(ROOT, file)), file);
});


test("iOS home-screen launch hides the install control and cannot reopen its dialog", async (t) => {
  const { w, el } = await setup(t, { iosStandalone: true });
  await tick();
  assert.equal(el("install-app").hidden, true);
  assert.doesNotMatch(el("install-app").textContent, /App mode/);
  w.SB.install.showHelp();
  assert.equal(el("install-dialog").open, false);
});

test("display-mode changes hide install UI and close stale installation guidance", async (t) => {
  const { el, media, listeners } = await setup(t);
  await tick();
  el("install-app").click();
  assert.equal(el("install-dialog").open, true);
  media.matches = true;
  listeners.forEach((fn) => fn());
  assert.equal(el("install-app").hidden, true);
  assert.equal(el("install-dialog").open, false);
  media.matches = false;
  listeners.forEach((fn) => fn());
  assert.equal(el("install-app").hidden, false, "normal browser tab can still access install help");
});


test("worker update offers a manual reload without interrupting playback; first install stays quiet", async t => {
  const s = await setup(t, { controlled: true });
  await tick();
  assert.equal(s.el("site-update-notice").hidden, true);
  s.workerEvents.controllerchange();
  assert.equal(s.el("site-update-notice").hidden, false);
  assert.match(s.el("site-update-notice").textContent, /Playback will stop/);
  const first = await setup(t);
  await tick();
  first.workerEvents.controllerchange();
  assert.equal(first.el("site-update-notice").hidden, true);
});
