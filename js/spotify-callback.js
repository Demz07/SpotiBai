/* No third-party resources on this page; remove the authorization code from history. */
(function () {
  "use strict";
  const params = new URLSearchParams(location.search);
  history.replaceState(null, "", location.pathname);
  const result = document.getElementById("auth-result");
  if (!window.opener || window.opener.closed) {
    result.textContent = "The SpotiBai sign-in window is no longer available. Close this tab and reconnect from Add songs. No session was saved.";
    return;
  }
  window.opener.postMessage({
    type: "spotibai-spotify-auth",
    state: params.get("state"),
    code: params.get("code"),
    error: params.get("error"),
  }, location.origin);
  result.textContent = "Sign-in returned to SpotiBai. You can close this window.";
})();
