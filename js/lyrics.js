/* ============================================================
   SpotiBai — lyrics service (LRCLIB)
   Ported from pocket-mp3-player: synced/plain lyrics search, scroll /
   focus / karaoke views, tap-to-sync offsets, prefetch & retries.
   ============================================================ */
(function (root) {
  "use strict";

  const SB = (root.SB = root.SB || {});
  const core = root.PlayerCore;

  const LYRICS_API = "https://lrclib.net/api/search";
  const OFFSETS_KEY = "spotibai:lyrics-offsets";
  const LEGACY_OFFSETS_KEY = "y2k-mp3:lyrics-offsets";
  const OPTS_KEY = "spotibai:lyrics-opts";
  const LEGACY_OPTS_KEY = "y2k-mp3:lyrics-opts";

  const LYRICS_TIMEOUT_MS = 8000;
  const LYRICS_RETRY_DELAYS = [1200, 3000];
  const LYRICS_AUTO_RETRY_MS = 15000;
  const LYRICS_AUTO_RETRIES = 4;
  const LYRICS_LEAD = 0.2; // show a line a moment before it is sung
  const LYRICS_MAX_DIFF = 15; // Reject incompatible cuts instead of displaying another version.
  const LYRICS_GAP_HINT = 3; // seconds difference that suggests SYNC

  let App = null;

  let lyricsCache = new Map(); // "id|title|artist" -> entry
  let lyricsOffsets = new Map(); // video id -> seconds
  let offsetSaveFailed = false;
  let lyricsAutoRetries = new Map();
  let lyricsAutoRetryTimer = null;
  let lyricsPrefetch = null; // { key, promise }
  let lyricsState = { key: null, trackId: null, status: "idle", lines: [] };
  let lyricsActiveIdx = -2;
  let lyricsUserScrollUntil = 0;
  let lyricsReqSeq = 0;
  let lyricsTapSync = false;
  let lyricsTapSyncTimer = null;
  const lyricsGapHinted = new Set();

  let opts = core.normalizeLyricsOptions(null);

  /* ---------------- persistence ---------------- */
  function loadState() {
    try {
      lyricsOffsets = core.parseLyricsOffsets(
        root.localStorage.getItem(OFFSETS_KEY) ||
          root.localStorage.getItem(LEGACY_OFFSETS_KEY),
      );
    } catch (e) {
      offsetSaveFailed = true;
    }
    try {
      opts = core.normalizeLyricsOptions(
        root.localStorage.getItem(OPTS_KEY) ||
          root.localStorage.getItem(LEGACY_OPTS_KEY),
      );
    } catch (e) {}
  }

  function saveOffsets() {
    try {
      root.localStorage.setItem(
        OFFSETS_KEY,
        core.serializeLyricsOffsets(lyricsOffsets),
      );
      offsetSaveFailed = false;
    } catch (e) {
      offsetSaveFailed = true;
    }
  }

  function saveOpts() {
    try {
      root.localStorage.setItem(OPTS_KEY, JSON.stringify(opts));
    } catch (e) {}
  }

  /* ---------------- small utils ---------------- */
  const el = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function isActive() {
    return App && (
      App.isLyricsViewVisible() ||
      (SB.visuals && SB.visuals.isOpen()) ||
      (SB.pip && SB.pip.isOpen())
    );
  }

  function offsetFor(id) {
    return lyricsOffsets.get(id) || 0;
  }

  function setOffset(id, value) {
    const next = Math.max(
      -core.MAX_LYRICS_OFFSET,
      Math.min(core.MAX_LYRICS_OFFSET, Math.round(value * 10) / 10),
    );
    lyricsOffsets.delete(id);
    if (next) lyricsOffsets.set(id, next);
    saveOffsets();
    updateOffsetLabel();
    lyricsActiveIdx = -2;
    lyricsUserScrollUntil = 0;
    updateHighlight();
  }

  function nudgeOffset(delta) {
    const id = lyricsState.trackId;
    if (!id) return;
    setOffset(id, offsetFor(id) + delta);
  }

  function updateOffsetLabel() {
    const node = el("lyr-offset");
    if (!node) return;
    const o = offsetFor(lyricsState.trackId);
    node.textContent = `${o > 0 ? "+" : ""}${o.toFixed(1)}s`;
    const status = el("lyr-save-status");
    if (status) {
      status.hidden = lyricsState.status !== "ok" || !lyricsState.synced;
      status.classList.toggle("save-error", offsetSaveFailed);
      status.textContent = offsetSaveFailed
        ? "Could not save sync on this device. Changes may be lost when you close the app."
        : lyricsOffsets.has(lyricsState.trackId)
          ? "Sync saved on this device — restored automatically next time."
          : "Sync adjustments auto-save for this video on this device.";
    }
  }

  /* ---------------- fetching ---------------- */
  async function fetchLyricsSearch(params, isWanted) {
    for (let attempt = 0; ; attempt++) {
      let status = 0;
      const ctrl =
        typeof AbortController === "function" ? new AbortController() : null;
      const timer = setTimeout(() => ctrl && ctrl.abort(), LYRICS_TIMEOUT_MS);
      try {
        const res = await fetch(`${LYRICS_API}?${params}`, ctrl ? { signal: ctrl.signal } : undefined);
        status = res.status;
        if (res.ok) {
          const data = await res.json();
          clearTimeout(timer);
          return isWanted() ? { data } : null;
        }
      } catch (e) {
        status = 0;
      }
      clearTimeout(timer);
      if (!isWanted()) return null;
      if (
        !core.isRetryableStatus(status) ||
        attempt >= LYRICS_RETRY_DELAYS.length
      ) {
        return { error: true, status };
      }
      await sleep(LYRICS_RETRY_DELAYS[attempt]);
      if (!isWanted()) return null;
    }
  }

  function buildLyricsEntry(match, results, pickedWithDuration) {
    const base = {
      results,
      match,
      pickedWithDuration,
      source: `${match.artistName || ""} - ${match.trackName || ""}`,
    };
    if (match.syncedLyrics) {
      const lines = core.parseLRC(match.syncedLyrics);
      if (lines.length) {
        return Object.assign(base, { status: "ok", synced: true, lines });
      }
    }
    if (match.plainLyrics) {
      const lines = String(match.plainLyrics)
        .split(/\r?\n/)
        .map((text) => ({ time: null, text: text.trim() }));
      return Object.assign(base, { status: "ok", synced: false, lines });
    }
    return Object.assign(base, { status: match.instrumental === true ? "instrumental" : "notfound", lines: [] });
  }

  async function searchLyrics(track, cfg) {
    const { isWanted, getDuration, allowStrict } = cfg;
    const q = core.cleanLyricsQuery(track.title, track.artist);
    if (!q.track) return { status: "notfound", lines: [] };
    const toParams = (a) => {
      const params = new URLSearchParams();
      ["track_name", "artist_name", "q"].forEach((k) => {
        if (a[k]) params.set(k, a[k]);
      });
      return params.toString();
    };

    let reached = false;
    if (q.artist) {
      const replies = await Promise.all(
        [
          { track_name: q.track, artist_name: q.artist },
          { q: `${q.artist} ${q.track}` },
        ].map((a) => fetchLyricsSearch(toParams(a), isWanted)),
      );
      if (replies.some((r) => !r) || !isWanted()) return null;
      const lists = replies.filter((r) => !r.error).map((r) => r.data);
      if (lists.length) reached = true;
      const pool = core.filterLyricsMatches(
        core.mergeLyricsResults(lists, q.track), q.track, q.artist,
      );
      const duration = getDuration();
      const match = core.pickLyricsMatch(pool, duration, LYRICS_MAX_DIFF);
      if (match) return buildLyricsEntry(match, pool, duration > 0);
    }

    // Title-only search is risky; only accept a length-matching result.
    if (allowStrict) {
      let duration = getDuration();
      if (!duration) duration = await waitForDuration(4000);
      if (!isWanted()) return null;
      if (duration) {
        const r = await fetchLyricsSearch(
          toParams({ track_name: q.track }),
          isWanted,
        );
        if (!r) return null;
        if (!r.error) {
          reached = true;
          const pool = core.filterLyricsMatches(
            core.mergeLyricsResults([r.data], q.track), q.track, q.artist,
          );
          const match = core.pickLyricsMatch(pool, duration, LYRICS_MAX_DIFF);
          if (match) {
            const entry = buildLyricsEntry(match, pool, true);
            entry.strict = true;
            return entry;
          }
        }
      }
    }
    return { status: reached ? "notfound" : "error", lines: [] };
  }

  async function waitForDuration(ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const d = App.times().duration;
      if (d > 0) return d;
      await sleep(250);
    }
    return 0;
  }

  /* ---------------- load / state machine ---------------- */
  function trackKey(track) {
    return `${track.id}|${track.title}|${track.artist}`;
  }

  function lyricsRetriesLeft(key) {
    return LYRICS_AUTO_RETRIES - (lyricsAutoRetries.get(key) || 0);
  }

  function scheduleAutoRetry(key) {
    clearTimeout(lyricsAutoRetryTimer);
    const used = lyricsAutoRetries.get(key) || 0;
    if (used >= LYRICS_AUTO_RETRIES) return;
    lyricsAutoRetries.set(key, used + 1);
    lyricsAutoRetryTimer = setTimeout(() => {
      if (
        isActive() &&
        lyricsState.key === key &&
        lyricsState.status === "error"
      ) {
        refreshForCurrent(true);
      }
    }, LYRICS_AUTO_RETRY_MS * (used + 1));
  }

  function schedulePrefetch() {
    if (!isActive() || App.state.queue.length < 2) return;
    const idx = App.predictNextTrackIndex ? App.predictNextTrackIndex() : core.predictNextIndex({
      ids: App.state.queue.map((t) => t.id),
      currentIndex: App.state.currentIndex,
      shuffle: App.state.isShuffle,
      repeat: App.state.isRepeat,
      bag: App.state.shuffleBag,
      isPlayable: (i) => !!App.state.queue[i] && !App.state.queue[i].failed,
    });
    const track = App.state.queue[idx];
    if (idx === App.state.currentIndex || !track || core.needsMetadata(track)) return;
    const key = trackKey(track);
    if (lyricsCache.has(key) || (lyricsPrefetch && lyricsPrefetch.key === key)) return;
    const promise = searchLyrics(track, {
      isWanted: () => true,
      getDuration: () => 0,
      allowStrict: false,
    })
      .then((entry) => {
        if (
          entry &&
          (entry.status === "ok" || entry.status === "instrumental")
        ) {
          lyricsCache.set(key, entry);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (lyricsPrefetch && lyricsPrefetch.key === key) lyricsPrefetch = null;
      });
    lyricsPrefetch = { key, promise };
  }

  async function loadLyrics(track, key, force) {
    const seq = ++lyricsReqSeq;
    const isWanted = () => seq === lyricsReqSeq;
    lyricsActiveIdx = -2;
    clearTimeout(lyricsAutoRetryTimer);
    let cached = !force && lyricsCache.get(key);
    if (!cached && !force && lyricsPrefetch && lyricsPrefetch.key === key) {
      lyricsState = { key, trackId: track.id, status: "loading", lines: [] };
      render();
      await lyricsPrefetch.promise;
      if (!isWanted()) return;
      cached = lyricsCache.get(key);
    }
    if (!cached) {
      lyricsState = { key, trackId: track.id, status: "loading", lines: [] };
      render();
      cached = await searchLyrics(track, {
        isWanted,
        getDuration: () => App.times().duration,
        allowStrict: true,
      });
      if (!cached || !isWanted()) return;
      if (cached.status !== "error") {
        lyricsCache.set(key, cached);
        lyricsAutoRetries.delete(key);
      }
    }
    lyricsState = Object.assign({ key, trackId: track.id }, cached);
    render();
    updateHighlight();
    if (cached.status === "error") scheduleAutoRetry(key);
    else schedulePrefetch();
  }

  /* Refresh the lyrics of the current song (called on track change and
     when the lyrics view opens). */
  function refreshForCurrent(force) {
    if (!App) return;
    const track = App.state.queue[App.state.currentIndex];
    if (!track) {
      lyricsReqSeq++;
      lyricsState = { key: null, trackId: null, status: "nosong", lines: [] };
      render();
      updateHeader(null);
      return;
    }
    updateHeader(track);
    if (core.needsMetadata(track)) {
      lyricsReqSeq++;
      lyricsState = { key: null, trackId: track.id, status: "waiting", lines: [] };
      render();
      return;
    }
    const key = trackKey(track);
    if (!force && key === lyricsState.key) return;
    return loadLyrics(track, key, force);
  }

  /* ---------------- header ---------------- */
  function updateHeader(track) {
    const titleEl = el("lyr-title");
    const artistEl = el("lyr-artist");
    const img = el("lyr-art");
    if (titleEl) titleEl.textContent = track ? App.displayCase(track.title) : "No song";
    if (artistEl) artistEl.textContent = track ? App.displayCase(track.artist) : "";
    if (!img) return;
    const id = track ? track.id : "";
    if (img.dataset.trackId !== id) {
      img.dataset.trackId = id || "";
      img.hidden = !id;
      if (!id) {
        img.removeAttribute("src");
        return;
      }
      const fallback = SB.art.youtubeThumb(id, "hqdefault");
      const official = SB.art.officialArtFor(id);
      img.dataset.official = official ? "1" : "0";
      img.onerror = () => {
        if (img.dataset.official === "1") {
          img.dataset.official = "0";
          img.src = fallback;
        }
      };
      img.src = official || fallback;
    } else if (id) {
      SB.art.applyImages(id);
    }
  }

  /* ---------------- messages ---------------- */
  function message(container, main, sub, cfg) {
    cfg = cfg || {};
    const box = document.createElement("div");
    box.className = "lyr-msg" + (cfg.loading ? " loading" : "");
    const a = document.createElement("span");
    a.textContent = main;
    box.appendChild(a);
    if (sub) {
      const b = document.createElement("small");
      b.textContent = sub;
      box.appendChild(b);
    }
    if (cfg.retry) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lyr-retry";
      btn.textContent = "Try again";
      btn.onclick = () => refreshForCurrent(true);
      box.appendChild(btn);
    }
    container.appendChild(box);
  }

  /* ---------------- render ---------------- */
  function render() {
    if (SB.visuals) SB.visuals.updateLyrics();
    const container = el("lyr-lines");
    const tag = el("lyr-tag");
    const sync = el("lyr-sync");
    const card = container && container.closest(".lyr-card");
    if (!container) return;
    container.textContent = "";
    container.scrollTop = 0;
    lyricsActiveIdx = -2;
    if (lyricsTapSync) {
      setTapSync(false);
      hideToast();
    }
    const st = lyricsState;
    const tapBtn = el("lyr-tapsync");
    if (tapBtn && !st.gapChecked) tapBtn.classList.remove("hint");
    const ok = st.status === "ok";
    container.className =
      "lyr-lines" + (ok ? (st.synced ? " synced" : " plain") : "");
    applyOptionsClasses();
    if (tag) {
      tag.hidden = !ok;
      tag.textContent = ok ? (st.synced ? "SYNCED" : "PLAIN") : "";
      tag.title = ok && st.source ? `Lyrics: ${st.source}` : "";
    }
    if (sync) sync.hidden = !(ok && st.synced);
    const focus = el("lyr-focus");
    if (focus) focus.classList.toggle("on", ok && !!st.synced);
    updateOffsetLabel();

    const track = App.state.queue[App.state.currentIndex];
    const songName = track
      ? `${App.displayCase(track.artist)} - ${App.displayCase(track.title)}`
      : "";
    switch (st.status) {
      case "nosong":
        message(container, "No song loaded", "Add songs to start");
        return;
      case "waiting":
        message(container, "Waiting for song info…", "", { loading: true });
        return;
      case "loading":
        message(container, "Searching lyrics…", songName, { loading: true });
        return;
      case "notfound":
        message(container, "No matching lyrics found", "Artist, version or duration did not match. Try another video or retry.", { retry: true });
        return;
      case "error":
        message(
          container,
          "Couldn't reach the lyrics service",
          lyricsRetriesLeft(st.key) > 0
            ? "Retrying automatically…"
            : "Check your connection",
          { retry: true },
        );
        return;
      case "instrumental":
        message(container, "Instrumental", "No lyrics to show");
        return;
      case "idle":
        return;
    }

    const frag = document.createDocumentFragment();
    st.lines.forEach((line, i) => {
      const node = document.createElement("div");
      node.className = "lyric-line" + (line.text ? "" : " gap");
      node.textContent = line.text || (st.synced ? "* * *" : "\u00a0");
      if (st.synced) node.onclick = () => onLineTap(i);
      frag.appendChild(node);
    });
    container.appendChild(frag);
    updateHighlight();
  }

  /* ---------------- options panel ---------------- */
  const OPT_LABELS = {
    view: ["View", { scroll: "Scroll", focus: "Focus", karaoke: "Karaoke" }],
    size: ["Size", { s: "S", m: "M", l: "L" }],
    align: ["Align", { left: "Left", center: "Center" }],
  };

  function buildOptsUI() {
    const rows = el("lyr-opts-rows");
    if (!rows) return;
    rows.textContent = "";
    Object.keys(OPT_LABELS).forEach((key) => {
      const [label, values] = OPT_LABELS[key];
      const row = document.createElement("div");
      row.className = "lyr-opt-row";
      const name = document.createElement("span");
      name.textContent = label;
      const seg = document.createElement("div");
      seg.className = "lyr-seg";
      seg.setAttribute("role", "group");
      seg.setAttribute("aria-label", label);
      Object.keys(values).forEach((val) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.key = key;
        btn.dataset.val = val;
        btn.textContent = values[val];
        btn.onclick = () => setOption(key, val);
        seg.appendChild(btn);
      });
      row.append(name, seg);
      rows.appendChild(row);
    });
  }

  function setOption(key, value) {
    opts = core.normalizeLyricsOptions(Object.assign({}, opts, { [key]: value }));
    saveOpts();
    applyOptionsClasses();
    syncOptsButtons();
    lyricsActiveIdx = -2;
    lyricsUserScrollUntil = 0;
    updateHighlight();
    SB.visuals?.updateLyrics?.();
  }

  function syncOptsButtons() {
    document
      .querySelectorAll("#lyr-opts-rows button")
      .forEach((btn) => {
        btn.setAttribute(
          "aria-pressed",
          opts[btn.dataset.key] === btn.dataset.val ? "true" : "false",
        );
      });
  }

  function applyOptionsClasses() {
    const card = document.querySelector(".lyr-card");
    const container = el("lyr-lines");
    if (card) {
      card.classList.remove(
        "view-scroll",
        "view-focus",
        "view-karaoke",
        "size-s",
        "size-m",
        "size-l",
      );
      card.classList.add(`view-${opts.view}`, `size-${opts.size}`);
    }
    if (container) container.classList.toggle("align-left", opts.align === "left");
  }

  function toggleOpts(force) {
    const panel = el("lyr-opts");
    const btn = el("lyr-opts-btn");
    if (!panel) return;
    const open = typeof force === "boolean" ? force : panel.hidden;
    panel.hidden = !open;
    if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      syncOptsButtons();
      const first = panel.querySelector('button[aria-pressed="true"]');
      if (first) first.focus({ preventScroll: true });
    } else if (btn) {
      btn.focus({ preventScroll: true });
    }
  }

  /* ---------------- tap sync ---------------- */
  function setTapSync(on) {
    const ok = isActive() && lyricsState.status === "ok" && lyricsState.synced;
    lyricsTapSync = !!on && ok;
    clearTimeout(lyricsTapSyncTimer);
    const container = el("lyr-lines");
    const focus = el("lyr-focus");
    const btn = el("lyr-tapsync");
    [container, focus].forEach((n) => {
      if (n) n.classList.toggle("tap-sync", lyricsTapSync);
    });
    if (btn) {
      btn.setAttribute("aria-pressed", String(lyricsTapSync));
      if (lyricsTapSync) btn.classList.remove("hint");
    }
    if (lyricsTapSync) {
      lyricsUserScrollUntil = 0;
      showToast("TAP THE LINE YOU HEAR NOW", true);
      lyricsTapSyncTimer = setTimeout(() => {
        setTapSync(false);
        hideToast();
      }, 20000);
    }
  }

  function syncToLine(i) {
    const line = lyricsState.lines && lyricsState.lines[i];
    const id = lyricsState.trackId;
    setTapSync(false);
    if (!line || line.time == null || !id) return;
    const { current, duration } = App.times();
    if (!duration) {
      App.flash("PLAY THE SONG, THEN SYNC");
      return;
    }
    setOffset(id, core.tapSyncOffset(current, line.time));
    const o = offsetFor(id);
    App.flash(
      offsetSaveFailed
        ? "LYRICS SYNCED FOR THIS SESSION — COULD NOT SAVE"
        : `SYNC SAVED ${o > 0 ? "+" : ""}${o.toFixed(1)}S`,
    );
  }

  function seekToLine(i) {
    const line = lyricsState.lines && lyricsState.lines[i];
    if (!line || line.time == null) return;
    const t = Math.max(0, line.time + offsetFor(lyricsState.trackId));
    App.seekToSeconds(t);
    lyricsUserScrollUntil = 0;
    updateHighlight();
  }

  function onLineTap(i) {
    if (lyricsTapSync) syncToLine(i);
    else seekToLine(i);
  }

  /* ---------------- highlight / scroll / karaoke ---------------- */
  function updateFocusLines(idx) {
    const lines = lyricsState.lines || [];
    const text = (i) =>
      i < 0 || i >= lines.length ? "" : lines[i].text || "* * *";
    const set = (id, i, fallback) => {
      const node = el(id);
      if (!node) return node;
      node.textContent = text(i) || fallback || "";
      node.dataset.i = i >= 0 && i < lines.length ? String(i) : "";
      return node;
    };
    set("lf-prev", idx - 1);
    const cur = set("lf-cur", idx, "* * *");
    set("lf-next", idx + 1);
    if (cur) {
      cur.dataset.full = cur.textContent;
      cur.dataset.sung = "";
      cur.classList.remove("bump");
      void cur.offsetWidth;
      cur.classList.add("bump");
    }
  }

  function updateKaraokeFill() {
    if (
      !isActive() ||
      opts.view !== "karaoke" ||
      lyricsState.status !== "ok" ||
      !lyricsState.synced
    ) {
      return;
    }
    const cur = el("lf-cur");
    if (!cur) return;
    const { current, duration } = App.times();
    const t = current + LYRICS_LEAD - offsetFor(lyricsState.trackId);
    const p = core.lyricLineProgress(
      lyricsState.lines,
      lyricsActiveIdx,
      t,
      duration,
    );
    const full = cur.dataset.full || "";
    const n = String(Math.round(p * full.length));
    if (cur.dataset.sung === n) return;
    cur.dataset.sung = n;
    const done = document.createElement("span");
    const todo = document.createElement("span");
    done.className = "k-done";
    todo.className = "k-todo";
    done.textContent = full.slice(0, Number(n));
    todo.textContent = full.slice(Number(n));
    cur.replaceChildren(done, todo);
  }

  /* Lyrics for a different-length version: hint the SYNC button once. */
  function maybeHintLengthGap(duration) {
    const st = lyricsState;
    if (!st.synced || !st.match || st.gapChecked || !duration) return;
    st.gapChecked = true;
    const id = st.trackId;
    const gap = core.lyricsLengthGap(st.match, duration);
    const btn = el("lyr-tapsync");
    if (btn) btn.classList.remove("hint");
    if (Math.abs(gap) < LYRICS_GAP_HINT || offsetFor(id)) return;
    if (btn) btn.classList.add("hint");
    if (lyricsGapHinted.has(id)) return;
    lyricsGapHinted.add(id);
    App.flash(
      `VIDEO ${Math.round(Math.abs(gap))}S ${gap > 0 ? "LONGER" : "SHORTER"} · OFF? TAP SYNC`,
    );
  }

  function scrollLineTo(container, top) {
    const reduce =
      root.matchMedia &&
      root.matchMedia("(prefers-reduced-motion: reduce)").matches;
    container.scrollTo({ top, behavior: reduce ? "auto" : "smooth" });
  }

  /* Runs on every animation frame while playing, and after seeks. */
  function updateHighlight() {
    if (!App || !isActive() || lyricsState.status !== "ok") return;
    const container = el("lyr-lines");
    if (!container) return;
    const { current, duration } = App.times();

    // A better-matching version may exist now the duration is known.
    if (lyricsState.results && !lyricsState.pickedWithDuration && duration) {
      lyricsState.pickedWithDuration = true;
      const better = core.pickLyricsMatch(
        lyricsState.results,
        duration,
        LYRICS_MAX_DIFF,
      );
      if (!better) {
        lyricsState = { ...lyricsState, status: "notfound", synced: false, lines: [], match: null };
        lyricsCache.set(lyricsState.key, lyricsState);
        render();
        return;
      }
      if (better && better !== lyricsState.match) {
        const entry = buildLyricsEntry(better, lyricsState.results, true);
        entry.strict = lyricsState.strict;
        lyricsCache.set(lyricsState.key, entry);
        lyricsState = Object.assign(
          { key: lyricsState.key, trackId: lyricsState.trackId },
          entry,
        );
        render();
        return;
      }
    }

    // The mini-player has its own compact lyric view. Do not scroll or focus
    // the hidden sidebar just because compact lyrics are active.
    if (!App.isLyricsViewVisible()) return;

    const userScrolling = Date.now() < lyricsUserScrollUntil;
    if (!lyricsState.synced) {
      // Plain lyrics: scroll along with the song.
      if (!userScrolling && duration > 0 && container.children.length) {
        const max = container.scrollHeight - container.clientHeight;
        const target = Math.round((current / duration) * max);
        if (Math.abs(container.scrollTop - target) > 2) {
          container.scrollTop = target;
        }
      }
      return;
    }

    maybeHintLengthGap(duration);
    const offset = offsetFor(lyricsState.trackId);
    const idx = core.lyricIndexAt(
      lyricsState.lines,
      current + LYRICS_LEAD - offset,
    );
    if (idx === lyricsActiveIdx) {
      updateKaraokeFill();
      return;
    }
    lyricsActiveIdx = idx;
    updateFocusLines(idx);
    updateKaraokeFill();
    const rows = container.children;
    for (let i = 0; i < rows.length; i++) {
      rows[i].classList.toggle("active", i === idx);
      rows[i].classList.toggle("past", i < idx);
    }
    if (!userScrolling) {
      const row = idx >= 0 ? rows[idx] : rows[0];
      if (row) {
        scrollLineTo(
          container,
          row.offsetTop - container.clientHeight / 2 + row.offsetHeight / 2,
        );
      }
    }
  }

  /* ---------------- toasts ---------------- */
  function showToast(msg, sticky) {
    const toast = el("lyr-toast");
    if (!toast) return;
    clearTimeout(toast._hideTimer);
    toast.textContent = msg;
    toast.classList.add("show");
    if (!sticky) {
      toast._hideTimer = setTimeout(() => toast.classList.remove("show"), 2600);
    }
  }

  function hideToast() {
    const toast = el("lyr-toast");
    if (!toast) return;
    clearTimeout(toast._hideTimer);
    toast.classList.remove("show");
  }

  /* ---------------- lifecycle hooks from app ---------------- */
  function onTrackChange() {
    if (!isActive()) return;
    refreshForCurrent();
    updateHighlight();
  }

  function onPlaying() {
    if (!isActive()) return;
    refreshForCurrent();
    lyricsActiveIdx = -2;
    updateHighlight();
    if (lyricsState.status !== "loading") schedulePrefetch();
  }

  /* Metadata arrived after the lyrics view was already waiting. */
  function onMetaChange() {
    if (!isActive()) return;
    const track = App.state.queue[App.state.currentIndex];
    updateHeader(track);
    if (!track || trackKey(track) !== lyricsState.key) refreshForCurrent();
  }

  /* Called when the lyrics tab becomes visible. */
  function onShown() {
    applyOptionsClasses();
    refreshForCurrent();
    render();
    updateHighlight();
  }

  function onHidden() {
    setTapSync(false);
    hideToast();
    toggleOpts(false);
  }

  function init(app) {
    App = app;
    loadState();
    buildOptsUI();
    applyOptionsClasses();
    syncOptsButtons();

    el("lyr-earlier").onclick = () => nudgeOffset(-0.5);
    el("lyr-later").onclick = () => nudgeOffset(0.5);
    el("lyr-tapsync").onclick = () => {
      const wasOn = lyricsTapSync;
      setTapSync(!wasOn);
      if (wasOn) hideToast();
    };
    el("lyr-opts-btn").onclick = () => toggleOpts();
    el("lyr-opts-done").onclick = () => toggleOpts(false);
    const panel = el("lyr-opts");
    if (panel) {
      panel.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          toggleOpts(false);
        }
      });
    }
    ["lf-prev", "lf-cur", "lf-next"].forEach((id) => {
      const node = el(id);
      if (node) {
        node.onclick = () => {
          if (node.dataset.i !== "") onLineTap(Number(node.dataset.i));
        };
      }
    });

    const lines = el("lyr-lines");
    if (lines) {
      const hold = () => (lyricsUserScrollUntil = Date.now() + 4000);
      lines.addEventListener("wheel", hold, { passive: true });
      lines.addEventListener("touchmove", hold, { passive: true });
    }

    root.addEventListener("online", () => {
      if (isActive() && lyricsState.status === "error") {
        refreshForCurrent(true);
      }
    });
  }

  SB.lyrics = {
    init,
    onTrackChange,
    onPlaying,
    onMetaChange,
    onShown,
    onHidden,
    updateHighlight,
    refreshForCurrent,
    // Shared read-only view for the mini-player; requests/cache/offsets stay here.
    snapshot: () => ({
      key: lyricsState.key,
      trackId: lyricsState.trackId,
      status: lyricsState.status,
      synced: !!lyricsState.synced,
      lines: lyricsState.lines || [],
      offset: offsetFor(lyricsState.trackId),
      lead: LYRICS_LEAD,
      options: { ...opts },
    }),
    isTapSync: () => lyricsTapSync,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
