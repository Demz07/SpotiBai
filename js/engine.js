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
  let probeReady = false;
  let pendingProbeResolve = null;

  let loadSeq = 0; // bumps on every load/stop
  let playbackConfirmedSeq = -1; // player really switched to this load
  let lastLoadAt = 0;
  let endedHandledSeq = -1; // (used by app via getSeq)
  let currentId = null;
  let currentAutoplay = false;

  let stallTimer = null;
  let stallStep = 0; // 0 = not nudged, 1 = nudged, 2 = reconnected
  let lastGoodTime = 0;

  const listeners = {};

  function on(evt, fn) {
    (listeners[evt] = listeners[evt] || []).push(fn);
  }

  function emit(evt, data) {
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
          ytReady = true;
          emit("ready");
        },
        onStateChange: onStateChange,
        onError: (event) => {
          clearStallWatchdog();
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
          probeReady = true;
        },
        onStateChange: () => {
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
      clearStallWatchdog();
      stallStep = 0;
      emit("state", { state: "playing" });
    } else if (state === YT.PlayerState.PAUSED) {
      clearStallWatchdog();
      emit("state", { state: "paused" });
    } else if (state === YT.PlayerState.BUFFERING) {
      emit("state", { state: "buffering" });
      // Frozen mid-song? Watchdog: nudge, reconnect, then give up.
      if (playbackConfirmedSeq === loadSeq && !stallTimer && currentAutoplay) {
        lastGoodTime = Math.max(lastGoodTime, getTime());
        armStallWatchdog();
      }
    } else if (state === YT.PlayerState.ENDED) {
      emit("state", { state: "ended" });
      emit("ended");
    } else {
      emit("state", { state: "unstarted" });
    }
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
        armStallWatchdog();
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
        armStallWatchdog();
        return;
      }
      // 3. give up -> app skips to the next track
      clearStallWatchdog();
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
    endedHandledSeq = loadSeq;
    // Validate at the API boundary as well as at import time. Passing a URL,
    // playlist ID or malformed value makes the widget API throw synchronously.
    currentId = root.PlayerCore.isVideoId(videoId) ? videoId : null;
    currentAutoplay = autoplay && currentId !== null;
    clearStallWatchdog();
    if (!currentId) {
      emit("error", { code: 2, seq: loadSeq });
      return loadSeq;
    }
    if (!ytReady) return loadSeq;
    if (autoplay) {
      ytPlayer.loadVideoById(videoId);
      ytPlayer.playVideo();
      armStallWatchdog();
    } else {
      ytPlayer.cueVideoById(videoId);
    }
    return loadSeq;
  }

  function play() {
    if (!ytReady || !currentId) return;
    ytPlayer.playVideo();
    stallStep = 0;
    armStallWatchdog();
  }

  function pause() {
    if (!ytReady) return;
    if (
      ytPlayer.getPlayerState() === root.YT.PlayerState.PLAYING
    ) {
      ytPlayer.pauseVideo();
    }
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

  /* Fallback for lost ENDED events (throttled background tabs). */
  function endedFallbackDue() {
    if (!ytReady || !currentId) return false;
    const YT = root.YT;
    const d = getDuration();
    const c = getTime();
    return (
      d > 0 &&
      c >= d - 0.5 &&
      Date.now() - lastLoadAt > 3000 &&
      ytPlayer.getPlayerState() === YT.PlayerState.ENDED
    );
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
