/* PWA installation is a browser/OS capability, not a shortcut we can fabricate.
   Loaded early in <head> so external YouTube loading cannot delay SW setup or
   make us miss beforeinstallprompt. No dependency on the playback application. */
(function (root) {
  "use strict";
  const SB = (root.SB = root.SB || {});
  const el = (id) => document.getElementById(id);
  const standalone = root.matchMedia?.("(display-mode: standalone)");
  const minimal = root.matchMedia?.("(display-mode: minimal-ui)");
  let pendingPrompt = null;
  let busy = false;
  let installed = false;
  let worker = "unsupported";
  let outcome = "";
  let updateAvailable = false;

  function appWindow() {
    return !!(standalone?.matches || minimal?.matches || root.navigator.standalone === true);
  }

  function secure() {
    return root.isSecureContext === true ||
      (root.isSecureContext !== false && (location.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)));
  }

  function topLevel() { return root.top === root; }

  function ios() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }

  function statusText() {
    if (appWindow()) return "SpotiBai is already running in app mode.";
    if (installed) return "Installation confirmed by your browser. Launch SpotiBai from your apps or launcher.";
    if (!secure()) return "App installation requires HTTPS (or localhost for development).";
    if (!topLevel()) return "Install from the site opened directly in Brave, not from an embedded preview or in-app browser.";
    if (busy) return "Waiting for your browser’s installation dialog…";
    if (outcome) return outcome;
    if (pendingPrompt) return "Your browser has made its app-install dialog available. Choose Install app to continue.";
    if (worker === "failed") return "The offline app setup failed. Check your connection and reload the published site.";
    if (worker === "preparing") return "Preparing the offline app. If eligible, your browser will make installation available.";
    return "The browser has not provided an app-install prompt. A missing prompt does not mean the app is installed.";
  }

  function guidanceText() {
    if (!secure() || !topLevel()) return "Open the published HTTPS site directly in a normal browser window, then choose Install app again. Installation is usually unavailable in private windows.";
    if (ios()) return "On iPhone/iPad, installation uses the OS/browser’s home-screen web-app flow. This website cannot provide a separate APK-style native install. If Brave only offers Add to Home Screen, that limitation cannot be overridden here.";
    return "In Brave on Android or desktop, open its menu and look for Install app / Install SpotiBai if offered (the exact label varies). Use a normal, up-to-date browser and allow app installation. If only Add shortcut / Add to Home Screen appears, we cannot turn that into a packaged native app. You can try Chrome or Edge where their app-install flow is supported. If already installed, launch the existing app instead.";
  }

  function render() {
    if (el("site-update-notice")) el("site-update-notice").hidden = !updateAvailable;
    const button = el("install-app");
    if (!button) return; // Early browser events can arrive before body parsing.
    const done = appWindow() || installed;
    button.hidden = done;
    button.disabled = busy || done;
    button.textContent = pendingPrompt && !done ? "Install app" : "Install options";
    if (done && el("install-dialog").open) hideHelp();
    button.classList.toggle("install-ready", !!pendingPrompt && !done);
    el("install-status").textContent = statusText();
    el("install-guidance").textContent = guidanceText();
    const confirm = el("install-confirm");
    confirm.disabled = busy || done || !pendingPrompt || !secure() || !topLevel();
    confirm.hidden = done;
    const checks = [
      `Secure connection: ${secure() ? "ready" : "HTTPS required"}`,
      `Browser context: ${topLevel() ? "direct page" : "embedded — open directly to install"}`,
      `Offline service worker: ${worker}`,
      `Browser install prompt: ${pendingPrompt ? "available" : done ? "app mode / installed" : "not currently provided"}`,
    ];
    el("install-checks").replaceChildren(...checks.map((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }));
  }

  function showHelp() {
    render();
    if (appWindow() || installed) return;
    const dialog = el("install-dialog");
    if (dialog.open) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else { dialog.setAttribute("open", ""); el("install-dismiss").focus(); }
  }

  function hideHelp() {
    const dialog = el("install-dialog");
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }

  async function promptInstall() {
    if (busy || appWindow() || installed) return;
    const event = pendingPrompt;
    if (!event || !secure() || !topLevel()) { showHelp(); return; }
    // A beforeinstallprompt event is single-use; do not reuse after dismissal.
    pendingPrompt = null;
    busy = true;
    outcome = "";
    render();
    try {
      await event.prompt(); // Called synchronously from the user's click.
      const choice = await event.userChoice;
      if (!installed) outcome = choice?.outcome === "accepted"
        ? "Install request accepted. Follow your browser/OS to finish; installation is not confirmed yet."
        : "Installation was dismissed. You can use the browser’s Install app menu or retry when it offers a new prompt.";
    } catch (e) {
      if (!installed) outcome = "The browser could not open its install dialog. Try the published site directly and check its Install app menu; no shortcut was created by this page.";
    } finally {
      busy = false;
      render();
      if (!installed && !appWindow()) showHelp();
    }
  }

  async function registerWorker() {
    if (!secure()) { worker = "HTTPS required"; render(); return; }
    if (!topLevel()) { worker = "open site directly"; render(); return; }
    if (!("serviceWorker" in navigator)) { render(); return; }
    worker = "preparing";
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener?.("controllerchange", () => {
      if (!hadController) return; // First install is not an update.
      updateAvailable = true;
      render(); // Never interrupt playback with an automatic reload.
    });
    try {
      const registration = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
      worker = registration.active ? "ready" : "preparing";
      render();
      if (navigator.serviceWorker.ready) {
        navigator.serviceWorker.ready.then(() => { worker = "ready"; render(); }).catch(() => { worker = "failed"; render(); });
      }
    } catch (e) { worker = "failed"; render(); }
  }

  root.addEventListener("beforeinstallprompt", (event) => {
    if (!secure() || !topLevel() || appWindow() || installed || typeof event.prompt !== "function") return;
    event.preventDefault();
    pendingPrompt = event;
    outcome = "";
    render();
  });
  root.addEventListener("appinstalled", () => {
    installed = true;
    pendingPrompt = null;
    outcome = "";
    render();
  });
  for (const media of [standalone, minimal]) {
    if (media?.addEventListener) media.addEventListener("change", render);
  }

  function initUI() {
    const reload = el("site-update-reload");
    if (reload) reload.onclick = () => root.location.reload();
    el("install-app").onclick = () => pendingPrompt ? promptInstall() : showHelp();
    el("install-confirm").onclick = promptInstall;
    el("install-dismiss").onclick = hideHelp;
    render();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initUI, { once: true });
  else initUI();
  registerWorker();
  SB.install = { promptInstall, showHelp, render };
})(typeof globalThis !== "undefined" ? globalThis : this);
