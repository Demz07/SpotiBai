/* Browser-managed, cross-tab Picture-in-Picture. Document PiP preserves the
   interactive player; video PiP draws a CORS-safe canvas for other browsers.
   YouTube stays in the original tab and remains the only audio source. */
(function (root) {
  "use strict";
  const SB = (root.SB = root.SB || {});
  const el = (id) => document.getElementById(id);
  let App;
  let pipWindow = null;
  let anchor = null;
  let player = null;
  let video = null;
  let stream = null;
  let canvas = null;
  let context = null;
  let timer = null;
  let timerWindow = null;
  let videoActive = false;
  let opening = false;
  let generation = 0;
  let artwork = null;
  let artworkId = null;
  let cancelPresentation = null;

  function capabilities() {
    if (root.isSecureContext === false) return "insecure";
    if (root.documentPictureInPicture?.requestWindow && root.top === root)
      return "document";
    const probe = document.createElement("video");
    const capture =
      typeof document.createElement("canvas").captureStream === "function";
    if (
      capture &&
      document.pictureInPictureEnabled &&
      typeof probe.requestPictureInPicture === "function"
    )
      return "video";
    try {
      if (capture && typeof probe.webkitSetPresentationMode === "function")
        return "webkit";
    } catch (e) {
      /* WebKit can reject this check before media is available. */
    }
    return "unsupported";
  }

  function isDocumentOpen() {
    return !!pipWindow && !pipWindow.closed;
  }
  function isOpen() {
    return isDocumentOpen() || videoActive;
  }

  function updateButtons() {
    document.querySelectorAll("[data-open-pip]").forEach((button) => {
      button.classList.toggle("on", isOpen());
      button.setAttribute(
        "aria-label",
        isOpen()
          ? "Picture-in-Picture options (window open)"
          : "Open Picture-in-Picture",
      );
    });
    el("pip-start").disabled =
      opening ||
      (!isOpen() && ["unsupported", "insecure"].includes(capabilities()));
  }

  function showDialog() {
    const dialog = el("pip-dialog");
    if (dialog.open) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else {
      dialog.setAttribute("open", "");
      dialog.setAttribute("role", "dialog");
      el("pip-dismiss").focus();
    }
  }

  function hideDialog() {
    const dialog = el("pip-dialog");
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  }

  function showLauncher() {
    const kind = capabilities();
    const descriptions = {
      document:
        "A separate always-on-top window with clickable playback controls, artwork options and lyrics. Move it to another display or switch to another tab or app.",
      video:
        "This browser supports video Picture-in-Picture. Artwork and lyrics will float above other tabs or apps. Use native/system media controls for playback; custom buttons and clickable lyrics require Document Picture-in-Picture.",
      webkit:
        "This browser offers native video Picture-in-Picture. Artwork and lyrics can float while you switch apps. Use system media controls; availability depends on your Safari/iOS version and device settings.",
      insecure:
        "Picture-in-Picture requires HTTPS (or localhost). Open the secure published site to use a floating window.",
      unsupported:
        "This browser does not expose the Picture-in-Picture APIs needed for this player. Try a browser with Document or video Picture-in-Picture support. Mobile Safari and some in-app browsers may not support canvas-based PiP. The bottom playback bar and available lock-screen media controls still work; a website cannot force an overlay permission.",
    };
    el("pip-support").textContent = descriptions[kind];
    el("pip-art").value = SB.visuals.getMode();
    el("pip-error").hidden = true;
    el("pip-start").textContent = isOpen()
      ? "Close floating window"
      : "Open floating window";
    updateButtons();
    showDialog();
  }

  function startTimer(owner) {
    stopTimer();
    timerWindow = owner;
    // rAF in the original tab stops when hidden. A Document PiP window has its
    // own visible timer; native video PiP uses a modest canvas capture rate.
    timer = owner.setInterval(() => {
      SB.visuals.updateProgress();
      SB.lyrics.updateHighlight();
      if (videoActive) drawFrame();
    }, 250);
  }

  function stopTimer() {
    if (timer !== null) timerWindow.clearInterval(timer);
    timer = null;
    timerWindow = null;
  }

  function restoreDocumentWindow(win) {
    if (pipWindow !== win) return;
    stopTimer();
    pipWindow = null;
    if (player && anchor) {
      player.querySelector("#mini-drag").disabled = false;
      anchor.replaceWith(player);
    }
    player = null;
    anchor = null;
    SB.visuals.syncVisibility();
    updateButtons();
  }

  async function openDocument(token) {
    const win = await root.documentPictureInPicture.requestWindow({
      width: 330,
      height: 640,
    });
    if (token !== generation) {
      win.close();
      return;
    }
    pipWindow = win;
    win.addEventListener("pagehide", () => restoreDocumentWindow(win), {
      once: true,
    });
    const doc = win.document;
    doc.title = "SpotiBai • Floating player";
    const base = doc.createElement("base");
    base.href = document.baseURI;
    doc.head.appendChild(base);
    // Copy links instead of reading cssRules, which fails for cross-origin CSS.
    document
      .querySelectorAll('link[rel="stylesheet"], style')
      .forEach((sheet) => {
        const copy = sheet.cloneNode(true);
        if (sheet.tagName === "LINK") copy.href = sheet.href;
        doc.head.appendChild(copy);
      });
    const style = doc.createElement("style");
    style.textContent = `
      html, body { margin: 0; min-height: 100%; height: auto; background: #171b18; }
      body { display: block; overflow: auto; }
      html body #mini-player { display: block !important; position: static;
        width: 100%; max-height: none; border: 0; border-radius: 0; box-shadow: none; }
      #mini-drag { cursor: default !important; pointer-events: none; }
      #mini-popout { display: none; }
      html body .mini-lyrics { max-height: 180px; }
    `;
    doc.head.appendChild(style);
    player = el("mini-player");
    anchor = document.createComment("mini-player returns here after PiP");
    player.before(anchor);
    doc.body.appendChild(player); // Adopt the real DOM: event handlers survive.
    player.hidden = false;
    player.querySelector("#mini-drag").disabled = true;
    SB.visuals.syncVisibility();
    SB.lyrics.refreshForCurrent();
    startTimer(win);
  }

  function loadArtwork(track) {
    const id = track?.id || null;
    if (id === artworkId) return;
    artworkId = id;
    artwork = null;
    if (!id) return;
    const img = new root.Image();
    // Never draw an opaque cross-origin image: that would taint the canvas and
    // break captureStream. A failed CORS fetch keeps the drawn record placeholder.
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (artworkId === id) artwork = img;
    };
    img.src = SB.art.officialArtFor(id) || SB.art.youtubeThumb(id, "hqdefault");
  }

  function drawText(text, x, y, maxWidth) {
    let fitted = String(text || "");
    while (fitted.length > 1 && context.measureText(fitted).width > maxWidth)
      fitted = fitted.slice(0, -2) + "…";
    context.fillText(fitted, x, y);
  }

  function drawFrame() {
    if (!context) return;
    const track = App.state.queue[App.state.currentIndex];
    const { current, duration } = track
      ? App.times()
      : { current: 0, duration: 0 };
    const mode = SB.visuals.getMode();
    loadArtwork(track);
    const c = context;
    c.fillStyle = "#171f1a";
    c.fillRect(0, 0, 640, 640);
    c.textAlign = "center";
    c.fillStyle = "#9cbba7";
    c.font = "bold 18px sans-serif";
    c.fillText("SPOTIBAI · FLOATING PLAYER", 320, 36);
    let y = 95;
    if (mode !== "hidden") {
      c.save();
      c.translate(320, 175);
      if (mode === "vinyl") {
        if (
          App.state.isPlaying &&
          !root.matchMedia("(prefers-reduced-motion: reduce)").matches
        )
          c.rotate((Date.now() / 15000) * Math.PI * 2);
        c.fillStyle = "#0b0c0b";
        c.beginPath();
        c.arc(0, 0, 116, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = "#333d35";
        for (let radius = 72; radius < 116; radius += 7) {
          c.beginPath();
          c.arc(0, 0, radius, 0, Math.PI * 2);
          c.stroke();
        }
        c.beginPath();
        c.arc(0, 0, 65, 0, Math.PI * 2);
        c.clip();
      }
      if (artwork) {
        const size = Math.min(artwork.naturalWidth, artwork.naturalHeight);
        const dest = mode === "vinyl" ? 130 : 230;
        c.drawImage(
          artwork,
          (artwork.naturalWidth - size) / 2,
          (artwork.naturalHeight - size) / 2,
          size,
          size,
          -dest / 2,
          -dest / 2,
          dest,
          dest,
        );
      } else {
        c.fillStyle = "#285a3b";
        c.fillRect(-65, -65, 130, 130);
        c.fillStyle = "#d9f9e3";
        c.font = "bold 60px sans-serif";
        c.fillText("♪", 0, 20);
      }
      c.restore();
      y = 333;
    }
    c.fillStyle = "#ffffff";
    c.font = "bold 30px sans-serif";
    drawText(
      track ? App.displayCase(track.title) : "Nothing playing",
      320,
      y,
      580,
    );
    c.fillStyle = "#a9bdb0";
    c.font = "22px sans-serif";
    drawText(
      track ? App.displayCase(track.artist) : "Add songs in the original tab",
      320,
      y + 34,
      570,
    );
    c.fillStyle = "#1ed760";
    c.font = "18px sans-serif";
    c.fillText(
      `${App.state.isPlaying ? "PLAYING" : "PAUSED"}  ·  ${root.PlayerCore.formatTime(current)} / ${root.PlayerCore.formatTime(duration)}`,
      320,
      y + 70,
    );
    c.fillStyle = "#405448";
    c.fillRect(40, y + 91, 560, 4);
    c.fillStyle = "#1ed760";
    c.fillRect(
      40,
      y + 91,
      duration > 0 ? 560 * Math.min(1, current / duration) : 0,
      4,
    );
    const snapshot = SB.lyrics.snapshot();
    const valid = track && snapshot.trackId === track.id;
    const synced = valid && snapshot.status === "ok" && snapshot.synced;
    const index = synced
      ? root.PlayerCore.lyricIndexAt(
          snapshot.lines,
          current + snapshot.lead - snapshot.offset,
        )
      : 0;
    if (valid && snapshot.status === "ok") {
      c.fillStyle = "#91a699";
      c.font = "14px sans-serif";
      c.fillText(synced ? "SYNCED LYRICS" : "PLAIN LYRICS · NO TIMESTAMPS", 320, y + 118);
      const start = Math.max(0, index - 1);
      for (
        let i = start;
        i <
        Math.min(start + (mode === "hidden" ? 9 : 3), snapshot.lines.length);
        i++
      ) {
        c.fillStyle = i === index ? "#effff3" : "#91a699";
        c.font = i === index ? "bold 26px sans-serif" : "22px sans-serif";
        drawText(
          snapshot.lines[i].text || "♪",
          320,
          y + 143 + (i - start) * 38,
          575,
        );
      }
    } else {
      const messages = {
        error: "Lyrics unavailable — retry in the original tab",
        notfound: "No lyrics found",
        instrumental: "Instrumental",
        waiting: "Waiting for song details…",
      };
      c.fillStyle = "#b5cabc";
      c.font = "21px sans-serif";
      drawText(
        !track
          ? "Add a song to see its lyrics"
          : (valid && messages[snapshot.status]) || "Finding the words…",
        320,
        y + 155,
        570,
      );
    }
    c.fillStyle = "#80998a";
    c.font = "16px sans-serif";
    c.fillText(
      "Use system media controls · Keep the source tab open",
      320,
      619,
    );
  }

  function releaseVideo() {
    if (cancelPresentation) cancelPresentation();
    stopTimer();
    videoActive = false;
    const oldVideo = video;
    video = null;
    if (oldVideo) {
      oldVideo.pause();
      oldVideo.srcObject = null;
      oldVideo.remove();
    }
    if (stream) stream.getTracks().forEach((track) => track.stop());
    stream = null;
    canvas = null;
    context = null;
    artwork = null;
    artworkId = null;
    if (App) updateButtons();
  }

  function enterWebKit(target) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        root.clearTimeout(timeout);
        target.removeEventListener("webkitpresentationmodechanged", changed);
        cancelPresentation = null;
        if (error) reject(error);
        else resolve();
      };
      const changed = () => {
        if (target.webkitPresentationMode === "picture-in-picture") finish();
      };
      const timeout = root.setTimeout(
        () => finish(new Error("Native PiP did not open.")),
        4000,
      );
      cancelPresentation = () => finish(new Error("Native PiP was cancelled."));
      target.addEventListener("webkitpresentationmodechanged", changed);
      try {
        target.webkitSetPresentationMode("picture-in-picture");
        changed();
      } catch (error) {
        finish(error);
      }
    });
  }

  async function openVideo(kind, token) {
    canvas = document.createElement("canvas");
    canvas.width = canvas.height = 640;
    context = canvas.getContext("2d");
    if (!context)
      throw new Error("Canvas capture is unavailable in this browser.");
    drawFrame();
    stream = canvas.captureStream(4);
    const target = document.createElement("video");
    video = target;
    target.muted = true;
    target.playsInline = true;
    target.setAttribute("playsinline", "");
    target.setAttribute("aria-hidden", "true");
    target.className = "pip-video-source";
    target.srcObject = stream;
    target.addEventListener("leavepictureinpicture", () => {
      if (video === target) releaseVideo();
    });
    target.addEventListener("webkitpresentationmodechanged", () => {
      if (videoActive && target.webkitPresentationMode !== "picture-in-picture")
        releaseVideo();
    });
    target.addEventListener("play", () => {
      if (videoActive && !App.state.isPlaying) SB.engine.play();
    });
    target.addEventListener("pause", () => {
      if (videoActive && App.state.isPlaying) SB.engine.pause();
    });
    document.body.appendChild(target);
    await target.play(); // Wait until the captured stream has video metadata.
    if (token !== generation) return;
    if (kind === "webkit") await enterWebKit(target);
    else await target.requestPictureInPicture();
    if (token !== generation) {
      await close();
      return;
    }
    if (video !== target) return; // The user may have already dismissed native PiP.
    videoActive = true;
    syncPlayback();
    SB.lyrics.refreshForCurrent();
    startTimer(root);
  }

  function syncPlayback() {
    if (!videoActive || !video) return;
    if (App.state.isPlaying && video.paused) video.play().catch(() => {});
    else if (!App.state.isPlaying && !video.paused) video.pause();
  }

  async function open() {
    if (opening) return;
    if (isOpen()) {
      await close();
      hideDialog();
      return;
    }
    const kind = capabilities();
    if (["unsupported", "insecure"].includes(kind)) {
      showLauncher();
      return;
    }
    opening = true;
    const token = ++generation;
    updateButtons();
    el("pip-error").hidden = true;
    try {
      if (kind === "document") await openDocument(token);
      else await openVideo(kind, token);
      if (token === generation) hideDialog();
    } catch (error) {
      if (pipWindow) {
        const win = pipWindow;
        restoreDocumentWindow(win);
        win.close();
      }
      releaseVideo();
      if (token === generation) {
        const message =
          error?.name === "NotAllowedError" || error?.name === "SecurityError"
            ? "The browser blocked the floating window. Open SpotiBai directly (not inside another site's preview), allow Picture-in-Picture, then tap Open again."
            : "Could not open Picture-in-Picture on this browser. Try opening the site directly in a supported browser; device, iframe or media restrictions may prevent it.";
        el("pip-error").textContent = message;
        el("pip-error").hidden = false;
        showDialog();
      }
    } finally {
      opening = false;
      updateButtons();
    }
  }

  async function close() {
    ++generation;
    if (pipWindow) {
      const win = pipWindow;
      restoreDocumentWindow(win);
      win.close();
    }
    const target = video;
    try {
      if (target && document.pictureInPictureElement === target)
        await document.exitPictureInPicture();
      else if (target?.webkitPresentationMode === "picture-in-picture")
        target.webkitSetPresentationMode("inline");
    } catch (e) {
      /* Release the captured stream even if the OS already closed it. */
    } finally {
      if (video === target) releaseVideo();
    }
  }

  function init(app) {
    App = app;
    document.querySelectorAll("[data-open-pip]").forEach((button) => {
      button.onclick = showLauncher;
    });
    el("pip-dismiss").onclick = () => hideDialog();
    el("pip-art").onchange = () => SB.visuals.setMode(el("pip-art").value);
    el("pip-start").onclick = open;
    root.addEventListener("pagehide", () => {
      close();
    });
    updateButtons();
  }

  SB.pip = {
    init,
    open,
    close,
    capabilities,
    isOpen,
    isDocumentOpen,
    getDocument: () => (isDocumentOpen() ? pipWindow.document : null),
    syncPlayback,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
