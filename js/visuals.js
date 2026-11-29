/* Queue artwork and desktop mini-player. Uses the existing engine and lyrics
   service: no second player, duplicate lyric requests or independent clocks. */
(function (root) {
  "use strict";
  const SB = (root.SB = root.SB || {});
  const el = (id) =>
    (SB.pip && SB.pip.getDocument()?.getElementById(id)) ||
    document.getElementById(id);
  const KEY = "spotibai:mini-player";
  const modes = ["vinyl", "square", "hidden"];
  const reduced = root.matchMedia("(prefers-reduced-motion: reduce)");
  let App;
  let prefs = { open: true, art: "vinyl" };
  let collageKey = null;
  let collageTracks = [];
  let collageOffset = 0;
  let collageTimer;
  let artId;
  let lyricLines;
  let lyricKey;
  let activeLine = -2;
  let scrollHoldUntil = 0;
  let seeking = false;
  let drag = null;

  function save() {
    try {
      root.localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch (e) {}
  }

  function isOpen() {
    return (
      !!App &&
      ((SB.pip && SB.pip.isDocumentOpen()) ||
        (prefs.open && root.innerWidth >= 1000)) &&
      !el("mini-player").hidden
    );
  }

  function image(track) {
    const img = SB.art.makeImg(track, "", "hqdefault");
    img.loading = "eager";
    return img;
  }

  function paintCollage(animate) {
    const mosaic = el("hero-mosaic");
    const n = collageTracks.length;
    const count = n === 1 ? 1 : n === 2 ? 2 : 4;
    mosaic.dataset.count = String(n ? count : 0);
    for (let i = 0; i < (n ? count : 0); i++) {
      let tile = mosaic.children[i];
      if (!tile) {
        tile = document.createElement("div");
        tile.className = "hero-tile";
        mosaic.appendChild(tile);
      }
      // Keep the outgoing image underneath the incoming one while it fades.
      while (tile.children.length > 1) tile.firstChild.remove();
      const track = collageTracks[(collageOffset + i) % n];
      const img = image(track);
      if (animate) img.className = "collage-in";
      img.style.setProperty("--tile-delay", `${i * 90}ms`);
      tile.appendChild(img);
    }
  }

  function scheduleCollage() {
    clearTimeout(collageTimer);
    if (
      !App ||
      collageTracks.length < 2 ||
      document.hidden ||
      reduced.matches ||
      App.state.view !== "home"
    )
      return;
    collageTimer = setTimeout(() => {
      collageOffset = (collageOffset + 1) % collageTracks.length;
      paintCollage(true);
      scheduleCollage();
    }, 4200);
  }

  function renderCollage() {
    if (!App) return;
    const tracks = App.state.queue.filter(
      (track, i, queue) =>
        queue.findIndex((item) => item.id === track.id) === i,
    );
    const key = tracks.map((track) => track.id).join(",");
    if (key !== collageKey) {
      collageKey = key;
      collageTracks = tracks;
      collageOffset = 0;
      el("hero-mosaic").replaceChildren();
      paintCollage(false);
      scheduleCollage();
    }
  }

  function renderPlayer() {
    if (!App) return;
    const track = App.state.queue[App.state.currentIndex];
    const playing = App.state.isPlaying;
    const player = el("mini-player");
    player.classList.toggle("playing", playing);
    el("mini-title").textContent = track
      ? App.displayCase(track.title)
      : "Nothing playing";
    el("mini-artist").textContent = track
      ? App.displayCase(track.artist)
      : "Add songs to start";
    el("mini-play").setAttribute("aria-label", playing ? "Pause" : "Play");
    el("mini-play").innerHTML =
      `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${playing ? "M6 5h4v14H6zm8 0h4v14h-4z" : "M8 5v14l11-7z"}"/></svg>`;
    ["mini-prev", "mini-next", "mini-play"].forEach((id) => {
      el(id).disabled = !track;
    });
    const id = track ? track.id : null;
    if (id !== artId) {
      artId = id;
      const img = image(track);
      img.id = "mini-art";
      el("mini-art").replaceWith(img);
    }
    updateProgress();
    if (SB.pip) SB.pip.syncPlayback();
  }

  function updateProgress() {
    if (!isOpen()) return;
    const track = App.state.queue[App.state.currentIndex];
    const { current, duration } = track
      ? App.times()
      : { current: 0, duration: 0 };
    const seek = el("mini-seek");
    seek.disabled = !(duration > 0);
    if (!seeking)
      seek.value =
        duration > 0
          ? String(Math.min(1000, (current / duration) * 1000))
          : "0";
    seek.style.setProperty("--seek", `${Number(seek.value) / 10}%`);
    el("mini-current").textContent = root.PlayerCore.formatTime(current);
    el("mini-duration").textContent = root.PlayerCore.formatTime(duration);
    seek.setAttribute(
      "aria-valuetext",
      `${root.PlayerCore.formatTime(current)} of ${root.PlayerCore.formatTime(duration)}`,
    );
    updateLyrics();
  }

  function updateLyrics() {
    if (!isOpen()) return;
    const snapshot = SB.lyrics.snapshot();
    const track = App.state.queue[App.state.currentIndex];
    const status = !track
      ? "nosong"
      : snapshot.trackId !== track.id
        ? "loading"
        : snapshot.status;
    const container = el("mini-lyrics");
    const key = `${track ? track.id : ""}|${snapshot.key}|${status}|${snapshot.synced}`;
    if (key !== lyricKey || snapshot.lines !== lyricLines) {
      lyricKey = key;
      lyricLines = snapshot.lines;
      activeLine = -2;
      scrollHoldUntil = 0;
      container.replaceChildren();
      container.scrollTop = 0;
      el("mini-retry").hidden = !["error", "notfound"].includes(status);
      el("mini-lyrics-tag").textContent =
        status === "ok" ? (snapshot.synced ? "SYNCED" : "PLAIN") : "";
      if (status === "ok") {
        snapshot.lines.forEach((line) => {
          const row = document.createElement(snapshot.synced ? "button" : "p");
          row.textContent = line.text || "♪";
          if (snapshot.synced) {
            row.type = "button";
            row.title = "Seek to this lyric";
            row.onclick = () =>
              App.seekToSeconds(
                Math.max(0, line.time + SB.lyrics.snapshot().offset),
              );
          }
          container.appendChild(row);
        });
      } else {
        const messages = {
          nosong: "Add a song to see its lyrics.",
          waiting: "Waiting for song details…",
          loading: "Finding the words…",
          idle: "Play a song to see its lyrics.",
          notfound: "No lyrics found for this song.",
          error: "Lyrics are unavailable. Check your connection and retry.",
          instrumental: "Just the music. This track is instrumental.",
        };
        const message = document.createElement("p");
        message.className = "mini-lyrics-message";
        message.textContent = messages[status] || "Lyrics unavailable.";
        container.appendChild(message);
      }
    }
    if (status !== "ok" || !snapshot.synced) return;
    const idx = root.PlayerCore.lyricIndexAt(
      snapshot.lines,
      App.times().current + snapshot.lead - snapshot.offset,
    );
    if (idx !== activeLine) {
      activeLine = idx;
      [...container.children].forEach((row, i) => {
        row.classList.toggle("active", i === idx);
        if (i === idx) row.setAttribute("aria-current", "true");
        else row.removeAttribute("aria-current");
      });
    }
    // Let the user browse or focus lyrics without fighting auto-scroll.
    if (
      Date.now() >= scrollHoldUntil &&
      !container.contains(container.ownerDocument.activeElement)
    ) {
      const row = container.children[Math.max(0, idx)];
      if (row)
        container.scrollTop = Math.max(
          0,
          row.offsetTop -
            container.offsetTop -
            container.clientHeight / 2 +
            row.offsetHeight / 2,
        );
    }
  }

  function clampPosition(x, y) {
    const rect = el("mini-player").getBoundingClientRect();
    return {
      x: Math.max(8, Math.min(x, root.innerWidth - rect.width - 8)),
      y: Math.max(8, Math.min(y, root.innerHeight - rect.height - 100)),
    };
  }

  function position(x, y) {
    if (SB.pip && SB.pip.isDocumentOpen()) return;
    const pos = clampPosition(x, y);
    prefs.x = pos.x;
    prefs.y = pos.y;
    const style = el("mini-player").style;
    style.left = `${pos.x}px`;
    style.top = `${pos.y}px`;
    style.right = "auto";
    style.bottom = "auto";
  }

  function syncVisibility() {
    if (SB.pip && SB.pip.isDocumentOpen()) {
      el("mini-player").hidden = false;
      renderPlayer();
      return;
    }
    const player = el("mini-player");
    const wasVisible = !player.hidden;
    player.hidden = !(prefs.open && root.innerWidth >= 1000);
    el("ctl-mini").setAttribute("aria-expanded", String(!player.hidden));
    el("ctl-mini").classList.toggle("on", !player.hidden);
    const label = player.hidden
      ? "Show in-tab mini-player"
      : "Hide in-tab mini-player";
    el("ctl-mini").setAttribute("aria-label", label);
    el("ctl-mini").title = label;
    if (!player.hidden) {
      if (Number.isFinite(prefs.x) && Number.isFinite(prefs.y))
        position(prefs.x, prefs.y);
      renderPlayer();
      if (!wasVisible) SB.lyrics.refreshForCurrent();
    }
  }

  function setMode(mode) {
    if (!modes.includes(mode)) return;
    prefs.art = mode;
    el("mini-player").dataset.art = mode;
    el("mini-player")
      .querySelectorAll("[data-mini-art]")
      .forEach((button) =>
        button.setAttribute(
          "aria-pressed",
          String(button.dataset.miniArt === mode),
        ),
      );
    if (isOpen() && Number.isFinite(prefs.x)) position(prefs.x, prefs.y);
    save();
  }

  function init(app) {
    App = app;
    try {
      const saved = JSON.parse(root.localStorage.getItem(KEY));
      if (saved && typeof saved === "object") {
        prefs.open = saved.open !== false;
        if (modes.includes(saved.art)) prefs.art = saved.art;
        if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
          prefs.x = saved.x;
          prefs.y = saved.y;
        }
      }
    } catch (e) {}
    el("mini-prev").onclick = () => App.prevTrack();
    el("mini-next").onclick = () => App.nextTrack();
    el("mini-play").onclick = () => App.togglePlay();
    el("mini-retry").onclick = () => SB.lyrics.refreshForCurrent(true);
    el("ctl-mini").onclick = () => {
      prefs.open = !prefs.open;
      syncVisibility();
      save();
    };
    el("mini-close").onclick = () => {
      if (SB.pip && SB.pip.isDocumentOpen()) {
        SB.pip.close();
        return;
      }
      prefs.open = false;
      syncVisibility();
      save();
      el("ctl-mini").focus();
    };
    el("mini-player").addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        el("mini-close").click();
      }
    });
    document.querySelectorAll("[data-mini-art]").forEach((button) => {
      button.onclick = () => setMode(button.dataset.miniArt);
    });
    const seek = el("mini-seek");
    seek.oninput = () => {
      seeking = true;
      seek.style.setProperty("--seek", `${Number(seek.value) / 10}%`);
      el("mini-current").textContent = root.PlayerCore.formatTime(
        (App.times().duration * Number(seek.value)) / 1000,
      );
    };
    seek.onchange = () => {
      seeking = false;
      App.seekToSeconds((App.times().duration * Number(seek.value)) / 1000);
      updateProgress();
    };
    seek.onblur = () => {
      seeking = false;
      updateProgress();
    };
    const lyrics = el("mini-lyrics");
    ["wheel", "touchmove", "pointerdown"].forEach((event) =>
      lyrics.addEventListener(
        event,
        () => {
          scrollHoldUntil = Date.now() + 5000;
        },
        { passive: true },
      ),
    );
    const handle = el("mini-drag");
    handle.onpointerdown = (event) => {
      if (SB.pip && SB.pip.isDocumentOpen()) return;
      if (event.button !== 0) return;
      const rect = el("mini-player").getBoundingClientRect();
      drag = {
        id: event.pointerId,
        dx: event.clientX - rect.left,
        dy: event.clientY - rect.top,
      };
      handle.setPointerCapture(event.pointerId);
    };
    handle.onpointermove = (event) => {
      if (drag && event.pointerId === drag.id)
        position(event.clientX - drag.dx, event.clientY - drag.dy);
    };
    const endDrag = () => {
      drag = null;
      save();
    };
    handle.onpointerup = endDrag;
    handle.onpointercancel = endDrag;
    handle.onlostpointercapture = endDrag;
    handle.onkeydown = (event) => {
      if (SB.pip && SB.pip.isDocumentOpen()) return;
      const deltas = {
        ArrowLeft: [-20, 0],
        ArrowRight: [20, 0],
        ArrowUp: [0, -20],
        ArrowDown: [0, 20],
      };
      const delta = deltas[event.key];
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = el("mini-player").getBoundingClientRect();
      position(rect.left + delta[0], rect.top + delta[1]);
      save();
    };
    root.addEventListener("resize", syncVisibility);
    document.addEventListener("visibilitychange", scheduleCollage);
    // View changes do not rebuild the queue, but must pause/resume its animation.
    new MutationObserver(scheduleCollage).observe(el("view-home"), {
      attributes: true,
      attributeFilter: ["class"],
    });
    if (reduced.addEventListener)
      reduced.addEventListener("change", scheduleCollage);
    setMode(prefs.art);
    syncVisibility();
  }

  SB.visuals = {
    init,
    isOpen,
    renderCollage,
    renderPlayer,
    updateProgress,
    updateLyrics,
    syncVisibility,
    setMode,
    getMode: () => prefs.art,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
