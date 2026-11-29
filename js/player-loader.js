/* Optional remote playback must never gate DOMContentLoaded or the local UI.
   No privacy-setting bypasses: report failures and let the user choose retry. */
(function (root) {
  "use strict";
  const SB = root.SB;
  let status = "idle", script = null, timer = null, attempt = 0;
  const notice = () => document.getElementById("player-load-notice");
  const button = () => document.getElementById("player-load-retry");

  function ready() {
    root.clearTimeout(timer);
    status = "ready";
    notice().hidden = true;
    button().disabled = false;
  }
  function fail() {
    if (SB.engine.isReady()) { ready(); return; }
    root.clearTimeout(timer);
    status = "unavailable";
    notice().hidden = false;
    button().disabled = false;
    root.dispatchEvent(new root.Event("spotibai:player-unavailable"));
  }
  function start() {
    if (status === "loading") return;
    if (SB.engine.isReady()) { ready(); return; }
    status = "loading";
    const request = ++attempt;
    const failed = () => { if (request === attempt) fail(); };
    button().disabled = true;
    timer = root.setTimeout(failed, 12000);
    try {
      if (typeof root.YT?.Player === "function") {
        SB.engine.retryInitialization();
        return;
      }
      script?.remove();
      script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = failed;
      document.head.append(script);
    } catch (e) { failed(); }
  }
  function boot() {
    SB.engine.on("ready", ready);
    button().onclick = start;
    start();
  }
  SB.playerLoader = { retry: start, get status() { return status; } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})(globalThis);
