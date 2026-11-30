/* Queue artwork and the shared Picture-in-Picture player. Uses the existing engine and lyrics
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
  let prefs = { art: "vinyl", lyrics: true, layout: "portrait" };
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

  function save() {
    try {
      root.localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch (e) {}
  }

  function isOpen() {
    return !!App && !!SB.pip?.isDocumentOpen() && !el("mini-player").hidden;
  }

  function image(track) {
    const img = SB.art.makeImg(track, "", "hqdefault");
    img.loading = "eager";
    return img;
  }

  function paintCollage(animate) {
    for (const [id, view] of [["hero-mosaic", "home"], ["lib-hero-mosaic", "library"]]) {
      paintMosaic(el(id), animate && App.state.view === view);
    }
  }

  function paintMosaic(mosaic, animate) {
    const n = collageTracks.length;
    const count = n === 1 ? 1 : n === 2 ? 2 : 4;
    mosaic.dataset.count = String(n ? count : 0);
    mosaic.parentElement.classList.toggle("has-collage", n > 0);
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
      !["home", "library"].includes(App.state.view)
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
      el("lib-hero-mosaic").replaceChildren();
      paintCollage(false);
      scheduleCollage();
    }
  }

  // Document PiP adopts the real mini-player into another document. Its art
  // must follow the main player's displayed source, not start a second lookup.
  function syncArtwork() {
    if (!App) return;
    const track = App.state.queue[App.state.currentIndex];
    const main = document.getElementById("np-art");
    const img = el("mini-art");
    if (!img) return;
    img.dataset.mirrorCurrent = "1";
    img.dataset.trackId = track?.id || "";
    const src = track && main?.dataset.trackId === track.id ? main.getAttribute("src") : "";
    img.hidden = !src || main.hidden;
    if (src) {
      if (img.getAttribute("src") !== src) img.setAttribute("src", src);
    } else img.removeAttribute("src");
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
    const busy = !!App.state.isBuffering;
    el("mini-play").classList.toggle("is-buffering", busy);
    el("mini-play").setAttribute("aria-busy", String(busy));
    el("mini-play").setAttribute("aria-label", busy ? "Loading audio — pause" : playing ? "Pause" : "Play");
    el("mini-play").innerHTML =
      `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${playing ? "M6 5h4v14H6zm8 0h4v14h-4z" : "M8 5v14l11-7z"}"/></svg>`;
    ["mini-prev", "mini-next", "mini-play"].forEach((id) => {
      el(id).disabled = !track;
    });
    const id = track ? track.id : null;
    if (id !== artId) {
      artId = id;
      const img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      img.draggable = false;
      img.dataset.mirrorCurrent = "1";
      img.loading = "eager";
      img.id = "mini-art";
      el("mini-art").replaceWith(img);
    }
    syncArtwork();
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
    if (!isOpen() || !prefs.lyrics) return;
    const snapshot = SB.lyrics.snapshot();
    const track = App.state.queue[App.state.currentIndex];
    const status = !track
      ? "nosong"
      : snapshot.trackId !== track.id
        ? "loading"
        : snapshot.status;
    const container = el("mini-lyrics");
    // Use the lyrics service's saved options, not separate PiP preferences.
    const display = root.PlayerCore.normalizeLyricsOptions(snapshot.options);
    const focused = status === "ok" && snapshot.synced && display.view !== "scroll";
    container.dataset.view = focused ? display.view : "scroll";
    container.dataset.size = display.size;
    container.dataset.align = display.align;
    const key = `${track ? track.id : ""}|${snapshot.key}|${status}|${snapshot.synced}|${display.view}|${display.size}|${display.align}`;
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
          row.dataset.full = row.textContent;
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
        row.hidden = focused && (i < idx - 1 || i > idx + 1);
        // Remove the previous line's karaoke spans when the active line moves.
        row.textContent = row.dataset.full;
        delete row.dataset.sung;
        if (i === idx) row.setAttribute("aria-current", "true");
        else row.removeAttribute("aria-current");
      });
    }
    if (display.view === "karaoke" && idx >= 0) {
      const row = container.children[idx];
      const full = row.dataset.full;
      const { current, duration } = App.times();
      const progress = root.PlayerCore.lyricLineProgress(
        snapshot.lines, idx, current + snapshot.lead - snapshot.offset, duration,
      );
      const sung = String(Math.round(progress * full.length));
      if (row.dataset.sung !== sung) {
        row.dataset.sung = sung;
        const done = container.ownerDocument.createElement("span");
        const todo = container.ownerDocument.createElement("span");
        done.className = "k-done";
        todo.className = "k-todo";
        done.textContent = full.slice(0, Number(sung));
        todo.textContent = full.slice(Number(sung));
        row.replaceChildren(done, todo);
      }
    }
    // Briefly allow manual browsing/keyboard focus, then resume automatic
    // following. A clicked/focused lyric must not disable following forever.
    if (Date.now() >= scrollHoldUntil) {
      const row = container.children[Math.max(0, idx)];
      if (row)
        container.scrollTop = Math.max(
          0,
          row.offsetTop -
            container.clientHeight / 2 +
            row.offsetHeight / 2,
        );
    }
  }

  function syncVisibility() {
    el("mini-player").hidden = !SB.pip?.isDocumentOpen();
    if (isOpen()) renderPlayer();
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
    save();
  }

  function setLyricsVisible(visible) {
    if (typeof visible !== "boolean") return;
    prefs.lyrics = visible;
    el("mini-lyrics-section").hidden = !visible;
    const toggle = el("mini-lyrics-toggle");
    toggle.textContent = visible ? "Hide lyrics" : "Show lyrics";
    toggle.setAttribute("aria-expanded", String(visible));
    el("pip-lyrics").value = visible ? "show" : "hide";
    save();
    if (visible) updateLyrics();
    SB.pip?.refresh?.();
  }

  function setLayout(layout) {
    if (!["portrait", "landscape"].includes(layout)) return;
    prefs.layout = layout;
    el("mini-player").dataset.layout = layout;
    el("mini-layout").value = layout;
    el("pip-layout").value = layout;
    save();
    SB.pip?.refreshLayout?.();
    updateLyrics();
  }

  function init(app) {
    App = app;
    try {
      const saved = JSON.parse(root.localStorage.getItem(KEY));
      if (saved && typeof saved === "object") {
        if (modes.includes(saved.art)) prefs.art = saved.art;
        if (typeof saved.lyrics === "boolean") prefs.lyrics = saved.lyrics;
        if (["portrait", "landscape"].includes(saved.layout)) prefs.layout = saved.layout;
      }
    } catch (e) {}
    el("mini-prev").onclick = () => App.prevTrack();
    el("mini-next").onclick = () => App.nextTrack();
    el("mini-play").onclick = () => App.togglePlay();
    el("mini-retry").onclick = () => SB.lyrics.refreshForCurrent(true);
    el("mini-lyrics-toggle").onclick = () => setLyricsVisible(!prefs.lyrics);
    el("mini-layout").onchange = () => setLayout(el("mini-layout").value);
    el("mini-close").onclick = () => {
      SB.pip?.close();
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
    ["wheel", "touchmove", "pointerdown", "focusin", "keydown"].forEach((event) =>
      lyrics.addEventListener(
        event,
        () => {
          scrollHoldUntil = Date.now() + 5000;
        },
        { passive: true },
      ),
    );
    document.addEventListener("visibilitychange", scheduleCollage);
    // Catches late catalog upgrades, image-error fallbacks and cleared artwork,
    // even while the mini-player is adopted into an open desktop PiP window.
    const mainArt = document.getElementById("np-art");
    if (mainArt) new MutationObserver(syncArtwork).observe(mainArt, {
      attributes: true, attributeFilter: ["src", "hidden", "data-track-id"],
    });
    // View changes do not rebuild the queue, but must pause/resume its animation.
    const collageObserver = new MutationObserver(scheduleCollage);
    for (const view of ["view-home", "view-library"]) {
      collageObserver.observe(el(view), {
        attributes: true,
        attributeFilter: ["class"],
      });
    }
    if (reduced.addEventListener)
      reduced.addEventListener("change", scheduleCollage);
    setMode(prefs.art);
    setLyricsVisible(prefs.lyrics);
    setLayout(prefs.layout);
    syncVisibility();
  }

  SB.visuals = {
    init,
    syncArtwork,
    isOpen,
    renderCollage,
    renderPlayer,
    updateProgress,
    updateLyrics,
    syncVisibility,
    setMode,
    getMode: () => prefs.art,
    setLyricsVisible,
    getLyricsVisible: () => prefs.lyrics,
    setLayout,
    getLayout: () => prefs.layout,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
