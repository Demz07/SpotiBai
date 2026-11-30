/* ============================================================
   SpotiBai — YouTube playback engine
   Wraps the IFrame API. Owns: load sequencing, stall watchdog
   (nudge -> reconnect -> give up), guarded playback clocks and the
   hidden probe player used to unpack playlists / radio mixes.
   Queue decisions (which track is next) stay in app.js.
   ============================================================ */
(function (root) {
  "use strict";

  const SB = (root.SB = root.SB || {});

  const STALL_TIMEOUT_MS = 10000;

  let ytPlayer = null;
  let ytProbe = null;
  let ytReady = false;
  let bootSeq = 0;
  let probeReady = false;
  let pendingProbeResolve = null;

  let loadSeq = 0; // bumps on every load/stop
  let playbackConfirmedSeq = -1; // player really switched to this load
  let playbackStartedSeq = -1; // completion requires this load to have played
  let lastLoadAt = 0;
  let endedHandledSeq = -1; // one completion per actual playback run
  let currentId = null;
  let currentAutoplay = false;
  let handoffRetrySeq = -1;

  let playbackTimer = null;
  let stallTimer = null;
  let stallStep = 0; // 0 = not nudged, 1 = nudged, 2 = reconnected
  let lastGoodTime = 0;

  const listeners = {};

  function on(evt, fn) {
    (listeners[evt] = listeners[evt] || []).push(fn);
  }

  function emit(evt, data) {
    if (evt === "state") data = { ...data, seq: loadSeq, wantsPlay: currentAutoplay };
    (listeners[evt] || []).forEach((fn) => {
      try {
        fn(data);
      } catch (e) {
        console.error("engine listener failed", evt, e);
      }
    });
  }

  /* ---------------- IFrame API boot ---------------- */
  function onYouTubeIframeAPIReady() {
    if (ytPlayer || typeof root.YT?.Player !== "function") return;
    const boot = ++bootSeq;
    ytPlayer = new root.YT.Player("yt-player", {
      height: "100%",
      width: "100%",
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        fs: 0,
        modestbranding: 1,
        rel: 0,
        playsinline: 1,
      },
      events: {
        onReady: () => {
          if (boot !== bootSeq) return;
          ytReady = true;
          emit("ready");
        },
        onStateChange: (event) => { if (boot === bootSeq) onStateChange(event); },
        onAutoplayBlocked: () => { if (boot === bootSeq) playbackBlocked("autoplay"); },
        onError: (event) => {
          if (boot !== bootSeq) return;
          clearStallWatchdog();
          stopPlaybackMonitor();
          currentAutoplay = false;
          emit("error", { code: event && event.data, seq: loadSeq });
        },
      },
    });

    ytProbe = new root.YT.Player("yt-probe", {
      height: "1",
      width: "1",
      playerVars: { autoplay: 0, controls: 0, playsinline: 1 },
      events: {
        onReady: () => {
          if (boot !== bootSeq) return;
          probeReady = true;
        },
        onStateChange: () => {
          if (boot !== bootSeq) return;
          if (pendingProbeResolve && ytProbe && ytProbe.getPlaylist) {
            const list = ytProbe.getPlaylist();
            if (Array.isArray(list) && list.length > 0) {
              const cb = pendingProbeResolve;
              pendingProbeResolve = null;
              cb(list);
            }
          }
        },
      },
    });
  }
  root.onYouTubeIframeAPIReady = onYouTubeIframeAPIReady;

  /* ---------------- state ---------------- */
  function onStateChange(event) {
    const YT = root.YT;
    const state = event.data;

    if (
      state === YT.PlayerState.PLAYING ||
      state === YT.PlayerState.PAUSED ||
      state === YT.PlayerState.CUED
    ) {
      playbackConfirmedSeq = loadSeq;
    }

    if (state === YT.PlayerState.PLAYING) {
      playbackStartedSeq = loadSeq;
      currentAutoplay = true;
      endedHandledSeq = -1; // Includes repeat-one replaying the same video.
      startPlaybackMonitor();
      clearStallWatchdog();
      stallStep = 0;
      emit("state", { state: "playing" });
    } else if (state === YT.PlayerState.PAUSED) {
      currentAutoplay = false;
      stopPlaybackMonitor();
      clearStallWatchdog();
      emit("state", { state: "paused" });
    } else if (state === YT.PlayerState.BUFFERING) {
      emit("state", { state: "buffering" });
      // Frozen mid-song? Watchdog: nudge, reconnect, then give up.
      if (playbackConfirmedSeq === loadSeq && !stallTimer && currentAutoplay) {
        lastGoodTime = Math.max(lastGoodTime, getTime());
        armStallWatchdog();
      }
    } else if (state === YT.PlayerState.CUED) {
      // loadVideoById/playVideo can race the widget becoming ready in a hidden
      // tab. Retry once only after the actual requested video is observable.
      retryAutoplayHandoff();
    } else if (state === YT.PlayerState.ENDED) {
      finishTrack();
    } else {
      emit("state", { state: "unstarted" });
    }
  }

  /* Queue progression must not depend on requestAnimationFrame: mobile
     browsers stop visual frames when switching apps, even when media continues.
     This is best effort only: no JS timer can run while the OS freezes the page. */
  function startPlaybackMonitor() {
    if (playbackTimer !== null || !currentAutoplay || !currentId) return;
    playbackTimer = root.setInterval(reconcilePlayback, 1000);
  }

  function stopPlaybackMonitor() {
    if (playbackTimer !== null) root.clearInterval(playbackTimer);
    playbackTimer = null;
  }

  function matchesCurrentVideo() {
    const data = videoData();
    return !!currentId && data?.video_id === currentId;
  }

  function finishTrack() {
    if (!ytReady || !currentAutoplay || playbackStartedSeq !== loadSeq ||
        !matchesCurrentVideo() || endedHandledSeq === loadSeq ||
        ytPlayer.getPlayerState() !== root.YT.PlayerState.ENDED) return;
    const seq = loadSeq;
    endedHandledSeq = seq;
    currentAutoplay = false;
    clearStallWatchdog();
    stopPlaybackMonitor();
    emit("state", { state: "ended", seq });
    emit("ended", { seq });
  }

  function retryAutoplayHandoff() {
    if (!ytReady || !currentAutoplay || !currentId ||
        playbackStartedSeq === loadSeq || handoffRetrySeq === loadSeq ||
        !matchesCurrentVideo()) return;
    const state = ytPlayer.getPlayerState();
    if (state !== root.YT.PlayerState.CUED && state !== -1) return;
    // Set before calling the widget: callbacks may be synchronous/re-entrant.
    handoffRetrySeq = loadSeq;
    ytPlayer.playVideo();
  }

  function reconcilePlayback() {
    if (!ytReady || !currentId || !currentAutoplay) return;
    if (matchesCurrentVideo()) {
      const observed = ytPlayer.getPlayerState();
      if (observed === root.YT.PlayerState.PLAYING && playbackStartedSeq !== loadSeq &&
          Date.now() - lastLoadAt >= 1500) {
        // Hidden tabs can miss PLAYING as well as ENDED. Confirm an observed
        // start, otherwise the completion guard can never advance this load.
        onStateChange({ data: observed });
        return;
      }
      if ((observed === root.YT.PlayerState.CUED || observed === -1) &&
          Date.now() - lastLoadAt >= 1500) retryAutoplayHandoff();
    }
    if (endedFallbackDue()) {
      finishTrack();
      return;
    }
    // A missed PAUSED event must not leave the UI claiming it is playing, or
    // make a lifecycle event override an OS/user pause with an automatic retry.
    if (playbackConfirmedSeq === loadSeq && matchesCurrentVideo() &&
        ytPlayer.getPlayerState() === root.YT.PlayerState.PAUSED) {
      onStateChange({ data: root.YT.PlayerState.PAUSED });
    }
  }

  function playbackBlocked(reason) {
    if (!currentId || !currentAutoplay) return;
    if (reason === "autoplay" && playbackStartedSeq === loadSeq &&
        matchesCurrentVideo() && ytPlayer.getPlayerState() === root.YT.PlayerState.PLAYING) return;
    currentAutoplay = false;
    clearStallWatchdog();
    stopPlaybackMonitor();
    // A policy/suspension failure is not an unplayable song. Keep the queue
    // selection intact and wait for a real play gesture, never skip all songs.
    emit("blocked", { seq: loadSeq, reason });
  }

  if (root.document?.addEventListener) {
    root.document.addEventListener("visibilitychange", reconcilePlayback);
    root.document.addEventListener("resume", reconcilePlayback);
    root.addEventListener("pageshow", reconcilePlayback);
  }

  /* ---------------- stall watchdog ---------------- */
  function clearStallWatchdog() {
    clearTimeout(stallTimer);
    stallTimer = null;
  }

  function armStallWatchdog() {
    clearStallWatchdog();
    const seq = loadSeq;
    stallTimer = setTimeout(() => {
      stallTimer = null;
      if (seq !== loadSeq || !ytReady || !currentId) return;
      const st = ytPlayer.getPlayerState();
      const YT = root.YT;
      if (st === YT.PlayerState.PLAYING || st === YT.PlayerState.PAUSED) {
        return;
      }
      if (stallStep === 0) {
        // 1. nudge it
        stallStep = 1;
        ytPlayer.playVideo();
        if (seq === loadSeq && currentAutoplay) armStallWatchdog();
        return;
      }
      if (root.document?.hidden && stallStep >= 1) {
        playbackBlocked("background");
        return;
      }
      if (stallStep === 1) {
        // 2. reconnect at the last good position
        stallStep = 2;
        emit("status", { text: "RECONNECTING..." });
        const at = Math.max(lastGoodTime, getTime());
        ytPlayer.loadVideoById({
          videoId: currentId,
          startSeconds: Math.max(0, Math.floor(at)),
        });
        ytPlayer.playVideo();
        if (seq === loadSeq && currentAutoplay) armStallWatchdog();
        return;
      }
      // 3. give up -> app skips to the next track
      clearStallWatchdog();
      stopPlaybackMonitor();
      currentAutoplay = false;
      emit("error", { code: "stall", seq: loadSeq });
    }, STALL_TIMEOUT_MS);
  }

  /* ---------------- controls ---------------- */
  function load(videoId, opts) {
    opts = opts || {};
    const autoplay = opts.autoplay !== false;
    loadSeq++;
    lastLoadAt = Date.now();
    lastGoodTime = 0;
    stallStep = 0;
    endedHandledSeq = -1;
    // Validate at the API boundary as well as at import time. Passing a URL,
    // playlist ID or malformed value makes the widget API throw synchronously.
    currentId = root.PlayerCore.isVideoId(videoId) ? videoId : null;
    currentAutoplay = autoplay && currentId !== null;
    stopPlaybackMonitor();
    clearStallWatchdog();
    if (!currentId) {
      emit("error", { code: 2, seq: loadSeq });
      return loadSeq;
    }
    emit("state", { state: autoplay ? "loading" : "paused" });
    if (!ytReady) return loadSeq;
    if (autoplay) {
      startPlaybackMonitor();
      ytPlayer.loadVideoById(videoId);
      if (currentAutoplay) ytPlayer.playVideo();
      if (currentAutoplay) armStallWatchdog();
    } else {
      ytPlayer.cueVideoById(videoId);
    }
    return loadSeq;
  }

  function play() {
    if (!ytReady || !currentId) return;
    currentAutoplay = true;
    startPlaybackMonitor();
    if (ytPlayer.getPlayerState() !== root.YT.PlayerState.PLAYING) emit("state", { state: "loading" });
    ytPlayer.playVideo();
    stallStep = 0;
    if (currentAutoplay) armStallWatchdog();
  }

  function pause() {
    currentAutoplay = false;
    clearStallWatchdog();
    stopPlaybackMonitor();
    emit("state", { state: "paused" });
    if (!ytReady || !currentId) return;
    ytPlayer.pauseVideo(); // Also cancels a pending/buffering autoplay request.
  }

  function toggle() {
    if (!ytReady || !currentId) return;
    if (ytPlayer.getPlayerState() === root.YT.PlayerState.PLAYING) {
      pause();
    } else {
      play();
    }
  }

  function stop() {
    loadSeq++;
    currentId = null;
    currentAutoplay = false;
    clearStallWatchdog();
    stopPlaybackMonitor();
    if (ytReady && ytPlayer && ytPlayer.stopVideo) ytPlayer.stopVideo();
  }

  function seekSeconds(sec) {
    if (!ytReady || !ytPlayer.seekTo) return;
    ytPlayer.seekTo(Math.max(0, sec), true);
    lastGoodTime = Math.max(0, sec);
  }

  function seekRatio(ratio) {
    const d = getDuration();
    if (d > 0) seekSeconds(d * Math.max(0, Math.min(1, ratio)));
  }

  function setVolume(v) {
    if (ytReady && ytPlayer.setVolume) ytPlayer.setVolume(v);
  }

  /* Guarded clocks: never trust the player until the new song is confirmed
     (YouTube keeps reporting the OLD video's time right after a switch). */
  function getTime() {
    if (!ytReady || playbackConfirmedSeq !== loadSeq || !currentId) return 0;
    const vd = ytPlayer.getVideoData ? ytPlayer.getVideoData() : null;
    if (vd && vd.video_id && vd.video_id !== currentId) return 0;
    return ytPlayer.getCurrentTime() || 0;
  }

  function getDuration() {
    if (!ytReady || playbackConfirmedSeq !== loadSeq || !currentId) return 0;
    const vd = ytPlayer.getVideoData ? ytPlayer.getVideoData() : null;
    if (vd && vd.video_id && vd.video_id !== currentId) return 0;
    return ytPlayer.getDuration() || 0;
  }

  function getState() {
    if (!ytReady) return "unstarted";
    const YT = root.YT;
    const st = ytPlayer.getPlayerState();
    if (st === YT.PlayerState.PLAYING) return "playing";
    if (st === YT.PlayerState.PAUSED) return "paused";
    if (st === YT.PlayerState.BUFFERING) return "buffering";
    if (st === YT.PlayerState.ENDED) return "ended";
    return "unstarted";
  }

  /* Poll the actual player state, not the playback clock: some players reset
     their clock to zero at ENDED. Never infer completion from elapsed wall time. */
  function endedFallbackDue() {
    return ytReady && !!currentId && currentAutoplay &&
      playbackStartedSeq === loadSeq && endedHandledSeq !== loadSeq &&
      matchesCurrentVideo() && Date.now() - lastLoadAt > 3000 &&
      ytPlayer.getPlayerState() === root.YT.PlayerState.ENDED;
  }

  /* Video metadata once playing (used when the oEmbed lookup failed). */
  function videoData() {
    if (!ytReady || !ytPlayer.getVideoData) return null;
    try {
      return ytPlayer.getVideoData();
    } catch (e) {
      return null;
    }
  }

  /* ---------------- playlist / mix probe ---------------- */
  /* Cue a playlist into the hidden probe player and read its IDs back. */
  function probePlaylist(listId) {
    return new Promise((resolve) => {
      if (!probeReady || !ytProbe || !ytProbe.cuePlaylist) {
        resolve([]);
        return;
      }
      let settled = false;
      const finish = (ids) => {
        if (settled) return;
        settled = true;
        pendingProbeResolve = null;
        resolve(Array.isArray(ids) ? ids : []);
      };
      pendingProbeResolve = finish;
      try {
        ytProbe.cuePlaylist({ listType: "playlist", list: listId });
      } catch (e) {
        finish([]);
        return;
      }
      setTimeout(() => {
        if (!settled && ytProbe && ytProbe.getPlaylist) {
          const list = ytProbe.getPlaylist();
          if (Array.isArray(list) && list.length > 0) {
            finish(list);
            return;
          }
        }
        finish([]);
      }, 3800);
    });
  }

  function isReady() {
    return ytReady;
  }

  SB.engine = {
    on,
    isReady,
    retryInitialization() {
      if (ytReady) return;
      ++bootSeq; // Ignore callbacks arriving from replaced/blocked iframes.
      for (const [id, player] of [["yt-player", ytPlayer], ["yt-probe", ytProbe]]) {
        const node = document.getElementById(id);
        const parent = node?.parentNode;
        try { player?.destroy?.(); } catch (e) { /* Blocked iframe may be gone. */ }
        if (parent && !document.getElementById(id)) {
          const placeholder = document.createElement("div");
          placeholder.id = id;
          parent.append(placeholder);
        }
      }
      ytPlayer = ytProbe = null;
      probeReady = false;
      onYouTubeIframeAPIReady();
    },
    load,
    play,
    pause,
    toggle,
    stop,
    seekSeconds,
    seekRatio,
    setVolume,
    getTime,
    getDuration,
    getState,
    videoData,
    endedFallbackDue,
    probePlaylist,
    get seq() {
      return loadSeq;
    },
    get currentId() {
      return currentId;
    },
    get lastLoadAt() {
      return lastLoadAt;
    },
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
