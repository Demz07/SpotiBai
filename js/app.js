/* ============================================================
   SpotiBai — application shell
   State, transport, Spotify-style views. Uses:
     PlayerCore (pure logic) · SB.engine · SB.art · SB.importer · SB.lyrics
   ============================================================ */
(function (root) {
  "use strict";

  const SB = (root.SB = root.SB || {});
  const core = root.PlayerCore;
  const $id = (id) => document.getElementById(id);

  /* ============================================================
     STATE
     ============================================================ */
  const state = {
    queue: [
      { id: "UqyT8IEBkvY", title: "24K MAGIC", artist: "BRUNO MARS" },
      {
        id: "OPf0YbXqDm0",
        title: "UPTOWN FUNK",
        artist: "MARK RONSON FT. BRUNO MARS",
      },
      { id: "fJ9rUzIMcZQ", title: "BOHEMIAN RHAPSODY", artist: "QUEEN" },
      { id: "y6120QOlsfU", title: "SANDSTORM", artist: "DARUDE" },
    ],
    currentIndex: 0,
    isPlaying: false,
    isBuffering: false,
    isRepeat: false,
    isShuffle: false,
    volume: 80,
    shuffleBag: [],
    playHistory: [],
    consecutiveErrorCount: 0,
    endedHandledSeq: -1,
    view: "home",
    queueView: "thumbs",
    libQuery: "",
    searchQuery: "",
    rightTab: "queue",
    restoredTrackCount: -1,
  };

  const QUEUE_STORAGE_KEY = "spotibai:queue";
  const LEGACY_QUEUE_KEY = "y2k-mp3:queue";
  const VIEW_STORAGE_KEY = "spotibai:view";
  const QUEUE_VIEWS = ["thumbs", "grid"];

  let saveQueueTimer = null;
  let rafId = null;
  let isDraggingSeek = false;
  let toastTimer = null;
  let lastVolume = 80;
  let searchPlaybackKey = "";
  let searchPlaybackQuery = "";
  let searchShuffleBag = [];
  let searchPlayHistory = [];
  let selectionMode = false;
  const selectedTrackIds = new Set();
  let pendingRemoval = null;
  let removalFocus = null;
  let sharingQueue = false;
  let playlistPlaybackIds = null;
  let playlistShuffleBag = [], playlistPlayHistory = [];
  let pendingPlay = false; // play requested before the YT engine was ready
  let vtToken = 0; // Last navigation wins, including delayed native callbacks.
  let routeTransition = null, routeAnimationCleanup = null, routeFocusTimer = null;
  const routeScroll = new Map();

  /* view history (back / forward) */
  const history = ["home"];
  let historyPos = 0;

  /* ============================================================
     PERSISTENCE
     ============================================================ */
  function loadSavedQueue() {
    try {
      const saved = core.parseSavedQueue(
        root.localStorage.getItem(QUEUE_STORAGE_KEY) ||
          root.localStorage.getItem(LEGACY_QUEUE_KEY),
      );
      if (saved) {
        state.queue = saved.tracks;
        state.currentIndex = saved.currentIndex;
        state.restoredTrackCount = saved.tracks.length;
      }
    } catch (e) {}
  }

  function saveQueueNow() {
    clearTimeout(saveQueueTimer);
    saveQueueTimer = null;
    try {
      root.localStorage.setItem(
        QUEUE_STORAGE_KEY,
        core.serializeQueue(state.queue, state.currentIndex),
      );
    } catch (e) {}
  }

  function scheduleSaveQueue() {
    clearTimeout(saveQueueTimer);
    saveQueueTimer = setTimeout(saveQueueNow, 300);
  }

  /* ============================================================
     SMALL HELPERS
     ============================================================ */
  /* Stored data is UPPERCASE (YouTube/LCD style); the UI shows Title Case. */
  function displayCase(s) {
    s = s == null ? "" : String(s);
    if (!s || /[a-z]/.test(s)) return s;
    if (!/[A-Z]/.test(s)) return s;
    return s
      .toLowerCase()
      .replace(/(^|\s)([^\s]+)/g, (m, sp, w) => {
        const fixed = w.replace(
          /^(\d+)([a-z]+)$/,
          (_, d, r) => d + r.toUpperCase(),
        );
        return sp + fixed.replace(/^[a-z]/, (c) => c.toUpperCase());
      });
  }

  /* Spotify-style time: 0:07 / 3:46 */
  function shortTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function times() {
    return {
      current: SB.engine.getTime(),
      duration: SB.engine.getDuration(),
    };
  }

  function flash(msg, busy) {
    const toast = $id("toast");
    if (!toast) return;
    clearTimeout(toastTimer);
    toast.textContent = String(msg || "").toUpperCase();
    toast.classList.add("show");
    toast.classList.toggle("busy", !!busy);
    toast.hidden = false;
    if (!busy) {
      toastTimer = setTimeout(() => {
        toast.classList.remove("show");
        setTimeout(() => {
          if (!toast.classList.contains("show")) toast.hidden = true;
        }, 250);
      }, 2600);
    }
  }

  function applyArtToImg(img, track, quality) {
    if (!img) return;
    if (!track || !track.id) {
      img.hidden = true;
      img.removeAttribute("src");
      delete img.dataset.trackId;
      return;
    }
    if (img.dataset.trackId === track.id) {
      SB.art.applyImages(track.id);
      img.hidden = false;
      return;
    }
    img.dataset.trackId = track.id;
    img.dataset.quality = quality || "hqdefault";
    img.hidden = false;
    const fallback = SB.art.youtubeThumb(track.id, img.dataset.quality);
    const official = SB.art.officialArtFor(track.id);
    img.dataset.official = official ? "1" : "0";
    img.onerror = () => {
      if (img.dataset.official === "1") {
        img.dataset.official = "0";
        img.src = fallback;
      } else {
        img.hidden = true;
      }
    };
    img.src = official || fallback;
  }

  function setHighlightedText(el, text, query) {
    if (!el) return;
    el.textContent = "";
    const ranges = query ? core.matchRanges(text, query) : [];
    let pos = 0;
    ranges.forEach(([start, end]) => {
      if (start > pos) el.appendChild(document.createTextNode(text.slice(pos, start)));
      const mark = document.createElement("mark");
      mark.className = "pl-hit";
      mark.textContent = text.slice(start, end);
      el.appendChild(mark);
      pos = end;
    });
    if (pos < text.length) el.appendChild(document.createTextNode(text.slice(pos)));
  }

  /* ============================================================
     ROW / CARD BUILDERS
     ============================================================ */
  const SVG_ROW_PLAY =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
  const SVG_ROW_PAUSE =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';
  const SVG_NOTE =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/></svg>';

  function songMenuButton(track) {
    const button = document.createElement("button");
    button.className = "icon-btn song-more";
    button.type = "button";
    button.title = "Song options";
    button.setAttribute("aria-label", `Options for ${displayCase(track.title)}`);
    button.setAttribute("aria-haspopup", "dialog");
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
    button.onclick = (e) => {
      e.stopPropagation();
      if (SB.playlists) SB.playlists.openSong(track, { remove: () => requestRemoval([track]) });
      else requestRemoval([track]); // Isolated shell harness / module load failure.
    };
    return button;
  }

  function buildTableHead() {
    const head = document.createElement("div");
    head.className = "tt-head";
    head.innerHTML =
      '<span class="idx-cell">#</span><span>Title</span><span class="album-heading">Album</span><span class="duration-heading">Time</span><span></span>';
    return head;
  }

  function rowPlayButton(idx, isActive, fromSearch = false) {
    const btn = document.createElement("button");
    btn.className = "row-play";
    btn.type = "button";
    btn.setAttribute("aria-label", isActive && state.isPlaying ? "Pause" : "Play");
    btn.innerHTML = isActive && state.isPlaying ? SVG_ROW_PAUSE : SVG_ROW_PLAY;
    btn.onclick = (e) => {
      e.stopPropagation();
      activateIndex(idx, fromSearch);
    };
    return btn;
  }

  function buildRow(track, idx, query, inLibrary = false, fromSearch = false) {
    const selecting = inLibrary && selectionMode;
    const isActive = idx === state.currentIndex;
    const row = document.createElement("div");
    row.className =
      "tr" +
      (isActive ? " active" : "") +
      (track.failed ? " failed" : "") +
      (track.checking ? " checking" : "");
    row.dataset.idx = String(idx);
    row.setAttribute("role", selecting ? "group" : "button");
    row.tabIndex = selecting ? -1 : 0;
    row.title = track.failed
      ? "Couldn't play — click to retry"
      : track.checking
        ? "Checking this song…"
        : `${displayCase(track.artist)} - ${displayCase(track.title)}`;
    row.onclick = () => selecting ? toggleSelectedTrack(track.id) : activateIndex(idx, fromSearch);
    row.onkeydown = (e) => {
      if (e.target !== row) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        if (selecting) toggleSelectedTrack(track.id);
        else activateIndex(idx, fromSearch);
      }
    };

    /* index / equalizer */
    const idxCell = document.createElement("div");
    idxCell.className = "idx-cell";
    const num = document.createElement("span");
    num.className = "num";
    if (track.checking) num.textContent = "…";
    else num.textContent = String(idx + 1);
    const bars = document.createElement("span");
    bars.className = "eqbars";
    bars.innerHTML = "<i></i><i></i><i></i>";
    if (selecting) {
      const check = document.createElement("input");
      check.type = "checkbox";
      check.className = "track-select";
      check.dataset.trackId = track.id;
      check.checked = selectedTrackIds.has(track.id);
      check.setAttribute("aria-label", `Select ${displayCase(track.title)}`);
      check.onclick = (e) => e.stopPropagation();
      check.onchange = () => toggleSelectedTrack(track.id);
      idxCell.appendChild(check);
    } else idxCell.append(num, bars, rowPlayButton(idx, isActive, fromSearch));

    /* art + title */
    const titleCell = document.createElement("div");
    titleCell.className = "title-cell";
    const art = SB.art.makeImg(track, "art");
    const ph = document.createElement("span");
    ph.className = "art-ph";
    ph.innerHTML = SVG_NOTE;
    // If even the thumbnail fails, show the note placeholder instead.
    ph.hidden = !!track.id;
    art.addEventListener("error", () => { ph.hidden = false; });
    art.addEventListener("load", () => { ph.hidden = true; });
    titleCell.append(art, ph);

    const text = document.createElement("div");
    text.className = "t-text";
    const titleEl = document.createElement("span");
    titleEl.className = "t-title";
    setHighlightedText(titleEl, displayCase(track.title || `TRACK ${track.id.slice(0, 5)}`), query);
    const artistEl = document.createElement("span");
    artistEl.className = "t-artist";
    setHighlightedText(artistEl, displayCase(track.artist || ""), query);
    text.append(titleEl, artistEl);
    titleCell.appendChild(text);

    /* artist column */
    const artistCell = document.createElement("div");
    artistCell.className = "artist-cell";
    setHighlightedText(artistCell, displayCase(track.artist || ""), query);

    const details = SB.art.metadataFor?.(track.id) || {};
    artistCell.classList.add("album-cell");
    artistCell.dataset.albumId = track.id;
    artistCell.textContent = details.album || "—";
    const duration = document.createElement("span");
    duration.className = "duration-cell"; duration.dataset.durationId = track.id;
    duration.textContent = details.duration ? shortTime(details.duration) : "—";
    /* actions */
    const actions = document.createElement("div");
    actions.className = "actions";
    if (track.failed) {
      const warn = document.createElement("span");
      warn.className = "badge-warn";
      warn.textContent = "!";
      warn.title = "This song can't play — click the row to retry";
      actions.appendChild(warn);
    }
    if (SB.likes) actions.appendChild(SB.likes.makeButton(track));
    actions.appendChild(songMenuButton(track));

    row.append(idxCell, titleCell, artistCell, duration, actions);
    return row;
  }

  function buildCard(track, idx) {
    const isActive = idx === state.currentIndex;
    const card = document.createElement("div");
    card.className = "card" + (track.failed ? " failed" : "");
    card.dataset.idx = String(idx);
    card.setAttribute("role", "button");
    card.tabIndex = 0;
    card.onclick = () => activateIndex(idx);
    card.onkeydown = (e) => {
      if (e.target !== card) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        activateIndex(idx);
      }
    };

    const artBox = document.createElement("div");
    artBox.className = "card-art";
    const note = document.createElement("span");
    note.className = "ph-note";
    note.innerHTML = SVG_NOTE;
    const img = SB.art.makeImg(track, "");
    img.style.position = "absolute";
    img.style.inset = "0";
    const play = document.createElement("button");
    play.className = "card-play";
    play.type = "button";
    play.setAttribute("aria-label", isActive && state.isPlaying ? "Pause" : "Play");
    play.innerHTML = isActive && state.isPlaying ? SVG_ROW_PAUSE : SVG_ROW_PLAY;
    play.onclick = (e) => {
      e.stopPropagation();
      activateIndex(idx);
    };
    artBox.append(note, img, play);

    const title = document.createElement("div");
    title.className = "card-title";
    title.textContent = displayCase(track.title) || `Track ${track.id.slice(0, 5)}`;
    const sub = document.createElement("div");
    sub.className = "card-sub";
    sub.textContent = displayCase(track.artist) || "Loading…";

    card.append(artBox, title, sub);
    return card;
  }

  function renderRowsInto(container, indices, query, withHead) {
    container.textContent = "";
    if (withHead !== false && container.classList.contains("track-table")) {
      container.appendChild(buildTableHead());
    }
    if (!indices.length) {
      const empty = document.createElement("div");
      empty.className = "tt-empty";
      empty.textContent = query
        ? `No songs match "${query.toUpperCase()}"`
        : "Nothing here yet — add some songs!";
      container.appendChild(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    indices.forEach((idx) => frag.appendChild(buildRow(state.queue[idx], idx, query)));
    container.appendChild(frag);
  }

  /* ============================================================
     RENDERERS
     ============================================================ */
  function renderCounts() {
    const n = state.queue.length;
    const label = `${n} song${n === 1 ? "" : "s"}`;
    $id("lib-nav-count").textContent = `Playlist · ${label}`;
    $id("hero-sub").textContent = label;
    $id("lib-sub").textContent = `${label} · saved on this device`;
  }

  function renderHome() {
    const empty = state.queue.length === 0;
    $id("hero-card").hidden = empty;
    $id("empty-hero").hidden = !empty;
    $id("shelf-jump").hidden = empty;
    $id("shelf-all").hidden = empty;

    SB.visuals.renderCollage();

    const cards = $id("home-cards");
    cards.textContent = "";
    state.queue.slice(0, 6).forEach((track, i) => cards.appendChild(buildCard(track, i)));

    renderRowsInto(
      $id("home-table"),
      state.queue.map((_, i) => i),
      "",
      false,
    );
    $id("home-table").prepend(buildTableHead());
  }

  function renderSearch() {
    const q = state.searchQuery.trim();
    const input = $id("global-search");
    if (input && input.value !== state.searchQuery) input.value = state.searchQuery;
    $id("global-search-clear").hidden = !state.searchQuery;
    $id("search-tips").hidden = !!q;
    $id("search-results-block").hidden = !q;
    if (!q) return;
    const hits = core.filterTrackIndices(state.queue, q);
    $id("search-playback-note").textContent = !hits.length
      ? "No matching songs. Your current playback continues unchanged."
      : isSearchPlayback() && searchPlaybackQuery === q
        ? "Playing your selected search matches. Choose a song to play; typing never changes playback."
        : "Choose a song to play. Searching does not interrupt your current music.";
    $id("search-results-count").textContent = `${hits.length}/${state.queue.length}`;
    $id("search-no-results").hidden = hits.length > 0;
    const table = $id("search-results");
    table.textContent = "";
    if (hits.length) {
      table.appendChild(buildTableHead());
      const frag = document.createDocumentFragment();
      hits.forEach((idx) => frag.appendChild(buildRow(state.queue[idx], idx, q, false, true)));
      table.appendChild(frag);
    }
  }

  function renderLibrary() {
    const q = state.libQuery.trim();
    const libInput = $id("lib-search");
    if (libInput && libInput.value !== state.libQuery) libInput.value = state.libQuery;
    const hits = core.filterTrackIndices(state.queue, q);
    $id("lib-search-count").textContent = q
      ? `${hits.length}/${state.queue.length}`
      : "";
    document.querySelectorAll(".vs-btn").forEach((btn) =>
      btn.setAttribute(
        "aria-pressed",
        btn.dataset.view === state.queueView ? "true" : "false",
      ),
    );

    const container = $id("lib-content");
    container.className = `lib-content view-${state.queueView}`;
    container.classList.toggle("is-selecting", selectionMode);
    syncSelectionUI();
    container.textContent = "";
    container.appendChild(buildTableHead());
    if (!hits.length) {
      const empty = document.createElement("div");
      empty.className = "tt-empty";
      empty.textContent =
        state.queue.length === 0
          ? "No tracks yet — press Add songs or paste a YouTube link anywhere."
          : `No songs match "${q.toUpperCase()}"`;
      container.appendChild(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    hits.forEach((idx) => frag.appendChild(buildRow(state.queue[idx], idx, q, true)));
    container.appendChild(frag);
    syncSelectionUI();
  }

  function renderNowPlaying() {
    SB.playlists?.syncPlayback?.();
    const track = state.queue[state.currentIndex];
    const has = !!track && state.queue.length > 0;

    applyArtToImg($id("np-art"), has ? track : null, "hqdefault");
    $id("np-art-ph").hidden = has;
    $id("np-title").textContent = has ? displayCase(track.title) : "SpotiBai";
    $id("np-title").title = $id("np-title").textContent;
    $id("np-artist").textContent = has
      ? displayCase(track.artist)
      : "Add songs to start";
    $id("np-artist").title = $id("np-artist").textContent;

    const playPath = state.isPlaying
      ? "M6 5h4v14H6zm8 0h4v14h-4z"
      : "M8 5v14l11-7z";
    $id("play-ic").innerHTML = `<path d="${playPath}"/>`;
    const playBtn = $id("ctl-play");
    const playLabel = state.isBuffering ? "Loading audio — pause" : state.isPlaying ? "Pause" : "Play";
    playBtn.title = playLabel;
    playBtn.setAttribute("aria-label", playLabel);
    playBtn.setAttribute("aria-busy", String(state.isBuffering));
    playBtn.classList.toggle("is-buffering", state.isBuffering);

    const sh = $id("ctl-shuffle");
    sh.classList.toggle("on", state.isShuffle);
    sh.setAttribute("aria-pressed", String(state.isShuffle));
    const rp = $id("ctl-repeat");
    rp.classList.toggle("on", state.isRepeat);
    rp.classList.toggle("repeat-one", state.isRepeat);
    rp.setAttribute("aria-pressed", String(state.isRepeat));

    ["hero-play", "lib-play"].forEach((id) => {
      const btn = $id(id);
      if (btn) btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${playPath}"/></svg>`;
    });
    $id("hero-shuffle").classList.toggle("on", state.isShuffle);
    $id("lib-shuffle").classList.toggle("on", state.isShuffle);

    SB.likes?.renderCurrent();
    SB.visuals.renderPlayer();
    document.body.classList.toggle("is-paused", !state.isPlaying);
    document.body.classList.toggle("is-playing", state.isPlaying);
  }

  function rpRow(track, idx, current) {
    const row = document.createElement("div");
    row.className =
      "rp-row" +
      (current ? " current" : "") +
      (current && state.isPlaying ? " playing" : "") +
      (track.failed ? " failed" : "");
    row.onclick = () => activateIndex(idx);

    const bars = document.createElement("span");
    bars.className = "eqbars";
    bars.innerHTML = "<i></i><i></i><i></i>";
    const art = SB.art.makeImg(track, "art");
    const ph = document.createElement("span");
    ph.className = "art-ph";
    ph.innerHTML = SVG_NOTE;
    ph.hidden = !!track.id;
    art.addEventListener("error", () => {
      ph.hidden = false;
    });
    if (track.id) art.hidden = false;

    const meta = document.createElement("div");
    meta.className = "rp-meta";
    const t = document.createElement("span");
    t.className = "rp-title";
    t.textContent = displayCase(track.title);
    const s = document.createElement("span");
    s.className = "rp-sub";
    s.textContent = displayCase(track.artist);
    meta.append(t, s);

    row.append(bars, art, ph, meta);
    if (!current) {
      row.appendChild(songMenuButton(track));
    }
    return row;
  }

  function renderRpQueue() {
    const now = $id("rp-now");
    const list = $id("rp-list");
    now.textContent = "";
    list.textContent = "";

    if (!state.queue.length) {
      now.innerHTML =
        '<div class="rp-empty">No tracks yet.<br/>Paste a YouTube link to start.</div>';
      $id("rp-next-title").hidden = true;
      return;
    }

    now.appendChild(rpRow(state.queue[state.currentIndex], state.currentIndex, true));
    const indices = getPlaybackIndices();
    const position = indices.indexOf(state.currentIndex);
    const rest = position < 0 ? indices : [...indices.slice(position + 1), ...indices.slice(0, position)];
    $id("rp-next-title").hidden = rest.length === 0;
    rest.forEach((idx) => list.appendChild(rpRow(state.queue[idx], idx, false)));
  }

  /* Full render — safe to call any time the queue may have changed. */
  function renderAll() {
    syncPlaybackScope();
    renderCounts();
    renderHome();
    renderSearch();
    renderLibrary();
    renderNowPlaying();
    renderRpQueue();
    scheduleSaveQueue();
    SB.search?.refreshQueueState();
    SB.art.applyImages(state.queue[state.currentIndex] && state.queue[state.currentIndex].id);
    SB.lyrics.onMetaChange();
  }

  /* ============================================================
     PROGRESS / ANIMATION LOOP
     ============================================================ */
  function updateProgressUI() {
    SB.visuals.updateProgress();
    if (isDraggingSeek) return;
    const { current, duration } = times();
    const pct = duration > 0 ? Math.min(100, Math.max(0, (current / duration) * 100)) : 0;
    $id("np-seek-fill").style.width = `${pct}%`;
    $id("np-seek-knob").style.left = `${pct}%`;
    $id("np-seek").setAttribute("aria-valuenow", String(Math.round(pct)));
    $id("np-cur").textContent = shortTime(current);
    $id("np-total").textContent = duration > 0 ? shortTime(duration) : "0:00";
  }

  function resetProgressUI() {
    $id("np-seek-fill").style.width = "0%";
    $id("np-seek-knob").style.left = "0%";
    $id("np-seek").setAttribute("aria-valuenow", "0");
    $id("np-cur").textContent = "0:00";
    $id("np-total").textContent = "0:00";
  }

  function loop() {
    updateProgressUI();
    SB.lyrics.updateHighlight();
    rafId = root.requestAnimationFrame(loop);
  }

  function startLoop() {
    if (rafId == null) rafId = root.requestAnimationFrame(loop);
  }

  function stopLoop() {
    if (rafId != null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    updateProgressUI();
    SB.lyrics.updateHighlight();
  }

  /* ============================================================
     TRANSPORT
     ============================================================ */
  /* Browsing is independent of playback. Only choosing a result captures a
     temporary search traversal scope; typing never replaces that selection. */
  function isSearchPlayback() {
    return !!searchPlaybackQuery;
  }

  function getPlaybackIndices() {
    return isSearchPlayback()
      ? core.filterTrackIndices(state.queue, searchPlaybackQuery)
      : playlistPlaybackIds
        ? playlistPlaybackIds.map((id) => state.queue.findIndex((t) => t.id === id)).filter((i) => i >= 0)
        : state.queue.map((_, i) => i);
  }

  function playbackHistory() {
    return isSearchPlayback() ? searchPlayHistory : playlistPlaybackIds ? playlistPlayHistory : state.playHistory;
  }

  function playbackBag() {
    return isSearchPlayback() ? searchShuffleBag : playlistPlaybackIds ? playlistShuffleBag : state.shuffleBag;
  }

  function syncPlaybackScope() {
    if (state.view !== "search" || !state.searchQuery.trim()) searchPlaybackQuery = "";
    const key = isSearchPlayback()
      ? JSON.stringify([searchPlaybackQuery, getPlaybackIndices().map((i) => state.queue[i].id)])
      : "";
    if (key === searchPlaybackKey) return;
    searchPlaybackKey = key;
    searchShuffleBag = [];
    searchPlayHistory = [];
    state.consecutiveErrorCount = 0;
    // Scope bookkeeping must never load, seek, stop or pause the current song.
  }

  function predictNextTrackIndex() {
    const indices = getPlaybackIndices();
    const position = core.predictNextIndex({
      ids: indices.map((i) => state.queue[i].id),
      currentIndex: indices.indexOf(state.currentIndex),
      shuffle: state.isShuffle,
      repeat: state.isRepeat,
      bag: playbackBag(),
      isPlayable: (i) =>
        !!state.queue[indices[i]] && !state.queue[indices[i]].failed,
    });
    return position < 0 ? -1 : indices[position];
  }

  function playTrack(index, options) {
    options = options || {};
    if (index < 0 || index >= state.queue.length) return;
    const autoplay = options.autoplay !== false;
    if ((isSearchPlayback() || playlistPlaybackIds) && !getPlaybackIndices().includes(index)) {
      index = getPlaybackIndices().find((i) => !state.queue[i].failed);
      if (index === undefined) {
        stopPlayback();
        renderAll();
        flash("NO MATCHING PLAYABLE SONGS");
        return;
      }
    }
    const prev = state.queue[state.currentIndex];
    if (
      options.recordHistory !== false &&
      prev &&
      prev.id !== state.queue[index].id
    ) {
      const history = playbackHistory();
      history.push(prev.id);
      if (history.length > 200) history.shift();
    }
    state.currentIndex = index;
    state.isBuffering = autoplay;
    $id("playback-notice").hidden = true;
    const track = state.queue[index];
    if (!SB.engine.isReady()) {
      pendingPlay = autoplay && SB.playerLoader?.status !== "unavailable";
    }
    SB.engine.load(track.id, { autoplay });
    resetProgressUI();
    renderAll();
    SB.art.refreshTrack(track, () => {
      SB.art.applyImages(track.id);
      applyArtToImg($id("np-art"), state.queue[state.currentIndex], "hqdefault");
      renderRpQueue();
    });
    SB.lyrics.onTrackChange();
    updateMediaSession();
    // The actual PLAYING event starts visual updates; queue monitoring lives
    // in the engine and does not require animation frames.
  }

  function activateIndex(idx, fromSearch = false) {
    const track = state.queue[idx];
    if (!track) return;
    endPlaylistPlayback();
    searchPlaybackQuery = fromSearch ? state.searchQuery.trim() : "";
    syncPlaybackScope();
    if (idx === state.currentIndex && SB.engine.currentId === track.id) {
      togglePlay();
      renderSearch();
      renderRpQueue();
      return;
    }
    if (track.failed) track.failed = false; // manual retry
    playTrack(idx);
  }

  function endPlaylistPlayback() {
    if (!playlistPlaybackIds) return;
    playlistPlaybackIds = null;
    playlistShuffleBag = []; playlistPlayHistory = [];
    $id("playlist-playback").hidden = true;
  }

  function isSavedPlaylistActive(tracks) {
    return !!playlistPlaybackIds && tracks.length === playlistPlaybackIds.length &&
      tracks.every((track, i) => track.id === playlistPlaybackIds[i]);
  }

  function playSavedPlaylist(tracks, index, name, options = {}) {
    const clean = core.parseSavedQueue(JSON.stringify({ tracks }))?.tracks || [];
    if (!clean.length || !clean[index]) return;
    const missing = clean.filter((track) => !state.queue.some((t) => t.id === track.id));
    if (state.queue.length + missing.length > 500) { flash("TRACK LIMIT REACHED — REMOVE SOME SONGS FIRST"); return; }
    // Keep the user's main queue and save only missing songs; playback traverses
    // this playlist snapshot in order until a queue song or Use full queue is chosen.
    state.queue.push(...missing);
    if (!options.keepView) showView("library");
    if (typeof options.shuffle === "boolean") state.isShuffle = options.shuffle;
    playlistPlaybackIds = clean.map((track) => track.id);
    playlistShuffleBag = []; playlistPlayHistory = [];
    $id("playlist-playback").hidden = false;
    $id("playlist-playback-name").textContent = `Playing playlist: ${name}`;
    const target = state.queue.findIndex((track) => track.id === clean[index].id);
    state.queue[target].failed = false;
    playTrack(target, { recordHistory: false });
  }

  function togglePlay() {
    if (!state.queue.length) {
      openAddModal();
      return;
    }
    if (
      isSearchPlayback() &&
      !getPlaybackIndices().some((i) => !state.queue[i].failed)
    ) {
      stopPlayback();
      flash("NO MATCHING PLAYABLE SONGS");
      return;
    }
    if (state.isBuffering) {
      pendingPlay = false;
      state.isBuffering = false;
      state.isPlaying = false;
      SB.engine.pause();
      renderNowPlaying();
      return;
    }
    if (!SB.engine.isReady()) {
      if (SB.playerLoader?.status === "unavailable") {
        flash("YOUTUBE UNAVAILABLE — USE RETRY YOUTUBE");
        return;
      }
      // Remember the intent — the engine plays the pre-cued track on ready.
      pendingPlay = true;
      state.isBuffering = true;
      renderNowPlaying();
      flash("LOADING PLAYER...", true);
      return;
    }
    if (!SB.engine.currentId) {
      playTrack(state.currentIndex);
      return;
    }
    SB.engine.toggle();
  }

  function nextTrack() {
    if (!state.queue.length) return;
    const indices = getPlaybackIndices();
    const ids = indices.map((i) => state.queue[i].id);
    const isPlayableAt = (position) => !state.queue[indices[position]].failed;
    let idx = -1;
    if (state.isShuffle && indices.length > 1) {
      const cur = state.queue[state.currentIndex]?.id || null;
      const pick = core.pickShuffleNext(
        ids,
        cur,
        playbackBag(),
        Math.random,
        (id) =>
          indices.some((i) => state.queue[i].id === id && !state.queue[i].failed),
      );
      if (isSearchPlayback()) searchShuffleBag = pick.bag;
      else if (playlistPlaybackIds) playlistShuffleBag = pick.bag;
      else state.shuffleBag = pick.bag;
      idx = pick.id ? state.queue.findIndex((t) => t.id === pick.id) : -1;
    } else if (indices.length) {
      const next = core.nextPlayableIndex(
        indices.indexOf(state.currentIndex),
        indices.length,
        isPlayableAt,
      );
      idx = next < 0 ? -1 : indices[next];
    }
    if (idx < 0) {
      // Reset only this scope for a future manual retry; never escape to other songs.
      indices.forEach((i) => (state.queue[i].failed = false));
      stopPlayback();
      renderAll();
      flash(indices.length ? "NO PLAYABLE TRACKS" : "NO MATCHING SONGS");
      return;
    }
    playTrack(idx);
  }

  function prevTrack() {
    if (!state.queue.length) return;
    const indices = getPlaybackIndices();
    if (
      indices.includes(state.currentIndex) &&
      SB.engine.isReady() &&
      SB.engine.getTime() > 4
    ) {
      seekToSeconds(0);
      return;
    }
    if (state.isShuffle) {
      const history = playbackHistory();
      while (history.length) {
        const id = history.pop();
        const i = indices.find(
          (i) => state.queue[i].id === id && !state.queue[i].failed,
        );
        if (i !== undefined && i !== state.currentIndex) {
          playTrack(i, { recordHistory: false });
          return;
        }
      }
    }
    const position = Math.max(0, indices.indexOf(state.currentIndex));
    for (let step = 1; step <= indices.length; step++) {
      const idx = indices[(position - step + indices.length) % indices.length];
      if (!state.queue[idx].failed) {
        playTrack(idx, { recordHistory: false });
        return;
      }
    }
    stopPlayback();
    flash("NO MATCHING PLAYABLE SONGS");
  }

  function handleTrackEnded(payload) {
    if (payload && payload.seq !== SB.engine.seq) return;
    if (!SB.engine.isReady() || !state.queue.length) return;
    if (!getPlaybackIndices().includes(state.currentIndex)) {
      nextTrack();
      return;
    }
    if (state.isRepeat) {
      SB.engine.seekSeconds(0);
      SB.engine.play();
      return;
    }
    if (state.endedHandledSeq === SB.engine.seq) return;
    state.endedHandledSeq = SB.engine.seq;
    nextTrack();
  }

  function stopPlayback() {
    pendingPlay = false;
    state.isBuffering = false;
    $id("playback-notice").hidden = true;
    SB.engine.stop();
    state.isPlaying = false;
    stopLoop();
    resetProgressUI();
    renderNowPlaying();
    renderRpQueue();
    updateMediaSession();
  }

  function toggleShuffle() {
    state.isShuffle = !state.isShuffle;
    if (isSearchPlayback()) searchShuffleBag = [];
    else if (playlistPlaybackIds) playlistShuffleBag = [];
    else state.shuffleBag = [];
    renderNowPlaying();
    flash(state.isShuffle ? "SHUFFLE ON" : "SHUFFLE OFF");
  }

  function toggleRepeat() {
    state.isRepeat = !state.isRepeat;
    renderNowPlaying();
    flash(state.isRepeat ? "REPEAT ON" : "REPEAT OFF");
  }

  function setVolume(v) {
    state.volume = Math.max(0, Math.min(100, Math.round(v)));
    if (state.volume > 0) lastVolume = state.volume;
    SB.engine.setVolume(state.volume);
    const fill = $id("np-vol-fill");
    const knob = $id("np-vol-knob");
    if (fill) fill.style.width = `${state.volume}%`;
    if (knob) knob.style.left = `${state.volume}%`;
    $id("np-vol").setAttribute("aria-valuenow", String(state.volume));
    updateVolumeIcon();
  }

  function updateVolumeIcon() {
    const ic = $id("vol-ic");
    if (!ic) return;
    if (state.volume === 0) {
      ic.innerHTML =
        '<path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z"/>';
    } else if (state.volume < 50) {
      ic.innerHTML =
        '<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z"/>';
    } else {
      ic.innerHTML =
        '<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>';
    }
  }

  function seekToSeconds(sec) {
    SB.engine.seekSeconds(sec);
    updateProgressUI();
    SB.lyrics.updateHighlight();
  }

  /* ============================================================
     QUEUE EDITS
     ============================================================ */
  function shownLibraryTracks() {
    return core.filterTrackIndices(state.queue, state.libQuery.trim()).map((i) => state.queue[i]);
  }

  function syncSelectionUI() {
    const ids = new Set(state.queue.map((track) => track.id));
    for (const id of selectedTrackIds) if (!ids.has(id)) selectedTrackIds.delete(id);
    const shown = shownLibraryTracks();
    const shownSelected = shown.filter((track) => selectedTrackIds.has(track.id)).length;
    $id("lib-selection").hidden = !selectionMode;
    $id("btn-select").setAttribute("aria-pressed", String(selectionMode));
    $id("btn-select").disabled = !state.queue.length && !selectionMode;
    $id("lib-selection-count").textContent = `${selectedTrackIds.size} selected`;
    $id("lib-remove-selected").disabled = !selectedTrackIds.size;
    $id("lib-add-selected").disabled = !selectedTrackIds.size || !SB.playlists?.openPicker;
    $id("lib-select-all").disabled = !shown.length;
    $id("lib-select-all").checked = !!shown.length && shownSelected === shown.length;
    $id("lib-select-all").indeterminate = shownSelected > 0 && shownSelected < shown.length;
    $id("btn-share").disabled = sharingQueue || !state.queue.length;
    $id("lib-content").querySelectorAll(".track-select").forEach((check) => {
      check.checked = selectedTrackIds.has(check.dataset.trackId);
      check.closest(".tr").classList.toggle("is-selected", check.checked);
    });
  }

  function toggleSelectedTrack(id) {
    if (selectedTrackIds.has(id)) selectedTrackIds.delete(id);
    else selectedTrackIds.add(id);
    syncSelectionUI();
  }

  function setSelectionMode(enabled) {
    selectionMode = enabled;
    if (!enabled) selectedTrackIds.clear();
    renderLibrary();
  }

  function closeRemoval() {
    const dialog = $id("remove-dialog");
    pendingRemoval = null;
    if (dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }

  function restoreRemovalFocus() {
    const fallback = state.view === "library" && !$id("btn-select").disabled ? $id("btn-select") : $id("ctl-play");
    const target = removalFocus?.isConnected && removalFocus !== document.body && !removalFocus.disabled ? removalFocus : fallback;
    target.focus({ preventScroll: true });
    removalFocus = null;
  }

  function requestRemoval(tracks, bulk = false) {
    const dialog = $id("remove-dialog");
    if (dialog.open) return;
    const targets = tracks.filter((track) => state.queue.includes(track));
    if (!targets.length) { flash("NO SONGS TO REMOVE"); return; }
    pendingRemoval = { tracks: targets, bulk };
    removalFocus = document.activeElement;
    $id("remove-dialog-title").textContent = targets.length === 1 ? "Remove song?" : `Remove ${targets.length} songs?`;
    $id("remove-dialog-description").textContent = targets.length === 1
      ? `Remove “${displayCase(targets[0].title)}” from your tracks? This cannot be undone.`
      : `Remove these ${targets.length} songs from your tracks? This cannot be undone. Songs added afterward will not be removed.`;
    $id("remove-dialog-list").replaceChildren(...targets.slice(0, 5).map((track) => {
      const li = document.createElement("li");
      li.textContent = `${displayCase(track.title)} — ${displayCase(track.artist)}`;
      return li;
    }));
    if (targets.length > 5) {
      const li = document.createElement("li");
      li.textContent = `…and ${targets.length - 5} more`;
      $id("remove-dialog-list").appendChild(li);
    }
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    $id("remove-cancel").focus();
  }

  // Importer/internal removal stays immediate. Per-row, bulk and clear controls
  // first collect a stable object-identity snapshot and ask for confirmation.
  function removeIndex(index, e) {
    if (e) e.stopPropagation();
    if (index < 0 || index >= state.queue.length) return;
    removeTracks([state.queue[index]]);
  }

  function removeTracks(tracks) {
    const targets = new Set(tracks);
    const current = state.queue[state.currentIndex];
    const oldIndex = state.currentIndex;
    const wasPlaying = state.isPlaying;
    const nextSurvivor = state.queue.slice(oldIndex + 1).find((track) => !targets.has(track));
    const kept = state.queue.filter((track) => !targets.has(track));
    if (kept.length === state.queue.length) { flash("SONGS ALREADY REMOVED"); renderLibrary(); return; }
    state.queue.splice(0, state.queue.length, ...kept);
    const ids = new Set(kept.map((track) => track.id));
    if (playlistPlaybackIds && !playlistPlaybackIds.some((id) => ids.has(id))) endPlaylistPlayback();
    state.shuffleBag = state.shuffleBag.filter((id) => ids.has(id));
    state.playHistory = state.playHistory.filter((id) => ids.has(id));
    searchShuffleBag = searchShuffleBag.filter((id) => ids.has(id));
    searchPlayHistory = searchPlayHistory.filter((id) => ids.has(id));
    for (const id of selectedTrackIds) if (!ids.has(id)) selectedTrackIds.delete(id);
    if (!kept.length) {
      state.currentIndex = 0;
      stopPlayback();
      renderAll();
      flash("TRACKS CLEARED");
      return;
    }
    const survivorIndex = kept.indexOf(current);
    if (survivorIndex >= 0) {
      state.currentIndex = survivorIndex;
      renderAll(); // Keep the current song, its clock and paused/playing state.
    } else {
      state.currentIndex = nextSurvivor ? kept.indexOf(nextSurvivor) : kept.length - 1;
      playTrack(state.currentIndex, { autoplay: wasPlaying, recordHistory: false });
    }
  }

  function clearPlaylist() {
    requestRemoval(state.queue.slice(), true);
  }

  /* ============================================================
     VIEW ROUTING
     ============================================================ */
  function showView(name, opts) {
    opts = opts || {};
    if (typeof name !== "string") return;
    if (name.startsWith("playlist:") && !SB.playlists?.hasPlaylist(name.slice(9))) name = "library";
    const isPlaylist = name.startsWith("playlist:");
    if (!isPlaylist && !["home", "search", "library"].includes(name)) return;
    const box = $id("views");
    const outgoing = box.querySelector(".view.active");
    const incoming = $id(isPlaylist ? "view-playlist" : `view-${name}`);
    const sameView = outgoing === incoming;
    const oldScroll = box.scrollTop;
    if (outgoing) routeScroll.set(outgoing.dataset.routeKey || outgoing.id, oldScroll);
    const token = ++vtToken;
    clearTimeout(routeFocusTimer);
    // Clean up the previous fallback immediately, then invalidate any delayed
    // View Transition update callback before it can restore an older route.
    if (routeAnimationCleanup) routeAnimationCleanup();
    if (routeTransition) { try { routeTransition.skipTransition?.(); } catch (e) {} }
    routeTransition = null;
    state.view = name;
    syncPlaybackScope();
    let applied = false;
    const apply = () => {
      if (token !== vtToken || applied) return;
      applied = true;
      renderSearch();
      renderRpQueue();
      if (isPlaylist) SB.playlists.renderDetail(name.slice(9));
      incoming.dataset.routeKey = isPlaylist ? name : incoming.id;
      document.querySelectorAll(".view").forEach(v => {
        const active = v === incoming;
        v.classList.toggle("active", active);
        v.inert = !active;
        v.setAttribute("aria-hidden", String(!active));
      });
      document.querySelectorAll(".nav-item, .bn-item[data-view]").forEach(b => b.classList.toggle("active", b.dataset.view === (isPlaylist ? "library" : name)));
      $id("lib-nav-queue").classList.toggle("active", name === "library");
      // Restore before the new snapshot, never via a later smooth scroll/RAF.
      box.scrollTo?.({ top: routeScroll.get(isPlaylist ? name : incoming.id) || 0, behavior: "instant" });
      if (!box.scrollTo) box.scrollTop = routeScroll.get(isPlaylist ? name : incoming.id) || 0;
      if (isPlaylist) routeFocusTimer = setTimeout(() => {
        if (token === vtToken && incoming.classList.contains("active")) $id("playlist-page-title").focus({ preventScroll: true });
      }, 30);
      if (name === "search") routeFocusTimer = setTimeout(() => {
        if (token === vtToken && incoming.classList.contains("active")) $id("global-search").focus({ preventScroll: true });
      }, 30);
    };
    const reduced = root.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const fallback = () => {
      if (token !== vtToken) return;
      const offset = outgoing?.offsetTop || 0;
      apply();
      if (sameView || reduced || !outgoing || typeof incoming.animate !== "function") return;
      // Keep the real outgoing panel painted while the incoming one fades in.
      // No cloned IDs, full-page fades, translations or blank intermediate frame.
      box.classList.add("route-crossfading");
      outgoing.classList.add("route-leaving");
      outgoing.style.top = `${offset + box.scrollTop - oldScroll}px`;
      const animations = [];
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        outgoing.classList.remove("route-leaving"); outgoing.style.removeProperty("top");
        box.classList.remove("route-crossfading");
        for (const animation of animations) animation.cancel();
        if (routeAnimationCleanup === cleanup) routeAnimationCleanup = null;
      };
      routeAnimationCleanup = cleanup;
      try {
        const timing = { duration: 220, easing: "ease-in-out", fill: "both" };
        animations.push(outgoing.animate([{ opacity: 1 }, { opacity: 0 }], timing));
        animations.push(incoming.animate([{ opacity: 0 }, { opacity: 1 }], timing));
        Promise.all(animations.map(animation => animation.finished)).then(cleanup, cleanup);
      } catch (e) { cleanup(); }
    };
    if (!sameView && !reduced && typeof document.startViewTransition === "function") {
      try {
        const transition = document.startViewTransition(apply);
        routeTransition = transition;
        transition.ready?.catch(() => {});
        transition.updateCallbackDone?.catch(() => {});
        const finish = () => {
          apply(); // Even a skipped/failed API must leave the chosen view usable.
          if (routeTransition === transition) routeTransition = null;
        };
        transition.finished.then(finish, finish);
      } catch (e) { fallback(); }
    } else fallback();

    if (opts.push !== false) {
      history.splice(historyPos + 1);
      if (history[historyPos] !== name) {
        history.push(name);
        historyPos = history.length - 1;
      }
    }
    updateHistoryButtons();
  }

  function updateHistoryButtons() {
    $id("nav-back").disabled = historyPos <= 0;
    $id("nav-fwd").disabled = historyPos >= history.length - 1;
  }

  function goHistory(delta) {
    const pos = historyPos + delta;
    if (pos < 0 || pos >= history.length) return;
    historyPos = pos;
    showView(history[pos], { push: false });
  }

  /* ============================================================
     RIGHT PANEL
     ============================================================ */
  function setRightTab(tab) {
    state.rightTab = tab;
    $id("rp-tab-queue").classList.toggle("active", tab === "queue");
    $id("rp-tab-lyrics").classList.toggle("active", tab === "lyrics");
    $id("rp-tab-queue").setAttribute("aria-selected", String(tab === "queue"));
    $id("rp-tab-lyrics").setAttribute("aria-selected", String(tab === "lyrics"));
    const showLyrics = tab === "lyrics";
    $id("rp-queue-body").hidden = showLyrics;
    $id("rp-lyrics-body").hidden = !showLyrics;
    $id("ctl-queue").classList.toggle("on", !showLyrics);
    $id("ctl-lyrics").classList.toggle("on", showLyrics);
    $id("ctl-queue").setAttribute(
      "aria-pressed",
      String(isPanelOpen() && !showLyrics),
    );
    $id("ctl-lyrics").setAttribute(
      "aria-pressed",
      String(isPanelOpen() && showLyrics),
    );
    if (showLyrics) SB.lyrics.onShown();
    else SB.lyrics.onHidden();
  }

  function isPanelOpen() {
    return document.body.classList.contains("panel-open");
  }

  function openPanel(tab) {
    document.body.classList.add("panel-open");
    setRightTab(tab || "queue");
    if (tab === "queue") renderRpQueue();
  }

  function closePanel() {
    SB.lyrics.onHidden();
    document.body.classList.remove("panel-open");
    $id("ctl-queue").setAttribute("aria-pressed", "false");
    $id("ctl-lyrics").setAttribute("aria-pressed", "false");
    $id("ctl-queue").classList.remove("on");
    $id("ctl-lyrics").classList.remove("on");
  }

  function togglePanel(tab) {
    if (isPanelOpen() && state.rightTab === tab) closePanel();
    else openPanel(tab);
  }

  function isLyricsViewVisible() {
    return isPanelOpen() && state.rightTab === "lyrics";
  }

  /* ============================================================
     ADD MODAL
     ============================================================ */
  function openAddModal(options) {
    $id("add-modal").hidden = false;
    if (options && options.import) return;
    const input = $id(options && options.links ? "bulk-input" : "yt-search-input");
    if (input && document.activeElement !== input) {
      setTimeout(() => {
        if (!$id("add-modal").hidden) input.focus({ preventScroll: true });
      }, 40);
    }
  }

  function closeAddModal() {
    SB.search?.cancel();
    SB.spotifyImport?.cancel();
    $id("add-modal").hidden = true;
  }

  /* ============================================================
     SHARE
     ============================================================ */
  function playerBaseUrl() {
    return root.location.href.replace(/[?#].*$/, "");
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      document.body.appendChild(ta);
      ta.select();
      try {
        return typeof document.execCommand === "function" && document.execCommand("copy");
      } finally {
        ta.remove();
      }
    } catch (e) {
      return false;
    }
  }

  async function shareQueue() {
    if (sharingQueue) return;
    const ids = [...new Set(state.queue.map((track) => track.id).filter(core.isVideoId))];
    if (!ids.length) { flash("NO TRACKS YET"); return; }
    const url = core.buildShareLink(playerBaseUrl(), ids);
    const count = Math.min(ids.length, core.MAX_SHARED_TRACKS);
    const label = `${count} SONG${count === 1 ? "" : "S"}${ids.length > count ? ` (FIRST ${count} OF ${ids.length})` : ""}`;
    const data = {
      title: "SpotiBai playlist",
      text: `My SpotiBai playlist (${count}${ids.length > count ? ` of ${ids.length}` : ""} song${count === 1 ? "" : "s"})`,
      url,
    };
    sharingQueue = true;
    syncSelectionUI();
    try {
      let canShare = typeof navigator.share === "function";
      if (canShare && typeof navigator.canShare === "function") {
        try { canShare = navigator.canShare(data); } catch (e) { canShare = false; }
      }
      if (canShare) {
        try {
          // Invoke directly from the click, before any async clipboard work.
          // Do not gate Android tablets or desktop-mode browsers on pointer type.
          await navigator.share(data);
          flash(`SHARED ${label}`);
          return;
        } catch (e) {
          if (e?.name === "AbortError") return; // User cancelled the sheet.
        }
      }
      if (await copyText(url)) { flash(`LINK COPIED - ${label}`); return; }
      try { root.prompt("Copy this link to share your playlist:", url); } catch (e) {}
    } finally {
      sharingQueue = false;
      syncSelectionUI();
    }
  }

  /* Opening a share link adds its songs after the ones already here.
     On a first visit the queue only holds the demo songs, so the shared
     songs replace those instead. */
  function receiveSharedLink(atStartup) {
    const href = root.location.href;
    if (!/[#?&]share=/.test(href)) return;
    const ids = core.parseShareLink(href);
    try {
      root.history.replaceState(null, "", playerBaseUrl());
    } catch (e) {}
    if (!ids.length) {
      flash("SHARED LINK IS EMPTY");
      return;
    }
    if (atStartup === true && state.restoredTrackCount === -1) {
      state.queue = [];
      state.currentIndex = 0;
      state.shuffleBag = [];
      state.playHistory = [];
    }
    flash(`ADDING ${ids.length} SHARED SONGS`);
    SB.importer.importTracks(ids, [], { shared: true });
  }

  /* ============================================================
     MEDIA SESSION
     ============================================================ */
  function updateMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const track = state.queue[state.currentIndex] ||
      { title: "SpotiBai", artist: "Music Player", id: "" };
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: displayCase(track.title) || "SpotiBai",
        artist: displayCase(track.artist) || "SpotiBai",
        album: "SpotiBai",
        artwork: track.id
          ? [
              {
                src:
                  SB.art.officialArtFor(track.id) ||
                  SB.art.youtubeThumb(track.id, "hqdefault"),
                sizes: "480x480",
                type: "image/jpeg",
              },
            ]
          : [],
      });
      navigator.mediaSession.playbackState = state.isPlaying ? "playing" : "paused";
    } catch (e) {}
  }

  function setupMediaSessionHandlers() {
    if (!("mediaSession" in navigator)) return;
    const handlers = [
      ["play", () => SB.engine.isReady() ? SB.engine.play() : togglePlay()],
      ["pause", () => { pendingPlay = false; state.isBuffering = false; state.isPlaying = false; SB.engine.pause(); renderNowPlaying(); }],
      ["previoustrack", () => prevTrack()],
      ["nexttrack", () => nextTrack()],
    ];
    handlers.forEach(([action, fn]) => {
      try {
        navigator.mediaSession.setActionHandler(action, fn);
      } catch (e) {}
    });
  }

  /* ============================================================
     SLIDERS (seek + volume)
     ============================================================ */
  function makeSlider(sliderEl, fillEl, knobEl, onChange) {
    if (!sliderEl) return;
    const ratioAt = (e) => {
      const r = sliderEl.getBoundingClientRect();
      return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
    };
    const preview = (ratio) => {
      fillEl.style.width = `${ratio * 100}%`;
      knobEl.style.left = `${ratio * 100}%`;
      sliderEl.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
    };
    sliderEl.addEventListener("pointerdown", (e) => {
      sliderEl.classList.add("dragging");
      try {
        sliderEl.setPointerCapture(e.pointerId);
      } catch (err) {}
      const r = ratioAt(e);
      preview(r);
      onChange(r, true);
    });
    sliderEl.addEventListener("pointermove", (e) => {
      if (!sliderEl.classList.contains("dragging")) return;
      const r = ratioAt(e);
      preview(r);
      onChange(r, true);
    });
    const end = () => {
      if (!sliderEl.classList.contains("dragging")) return;
      sliderEl.classList.remove("dragging");
      onChange(null, false);
    };
    sliderEl.addEventListener("pointerup", end);
    sliderEl.addEventListener("pointercancel", end);
    sliderEl.addEventListener("keydown", (e) => {
      const now = Number(sliderEl.getAttribute("aria-valuenow")) || 0;
      let next = null;
      if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = (now - 5) / 100;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") next = (now + 5) / 100;
      if (e.key === "Home") next = 0;
      if (e.key === "End") next = 1;
      if (next == null) return;
      e.preventDefault();
      next = Math.max(0, Math.min(1, next));
      preview(next);
      onChange(next, false);
    });
  }

  /* ============================================================
     ENGINE EVENTS
     ============================================================ */
  function onEngineState(msg) {
    if (msg.seq != null && msg.seq !== SB.engine.seq) return;
    if (msg.state === "loading" || msg.state === "buffering") {
      state.isBuffering = msg.wantsPlay !== false;
      renderNowPlaying();
      SB.pip?.refresh?.();
      return;
    }
    if (["playing", "paused", "ended"].includes(msg.state)) state.isBuffering = false;
    if (msg.state === "playing") {
      $id("playback-notice").hidden = true;
      state.consecutiveErrorCount = 0;
      state.isPlaying = true;
      renderNowPlaying();
      renderRpQueue();
      startLoop();
      updateMediaSession();
      SB.lyrics.onPlaying();

      // Metadata fallback: no oEmbed answer? Use the player's own title.
      const track = state.queue[state.currentIndex];
      if (track && core.needsMetadata(track)) {
        const vd = SB.engine.videoData();
        if (vd && vd.title) {
          const meta = core.parseTrackTitle(vd.title, vd.author || "YOUTUBE AUDIO");
          track.title = meta.title || vd.title.toUpperCase();
          track.artist = meta.artist;
          renderAll();
        }
      }
    } else if (msg.state === "paused") {
      state.isPlaying = false;
      stopLoop();
      renderNowPlaying();
      renderRpQueue();
      updateMediaSession();
    } else if (msg.state === "ended") {
      renderNowPlaying();
    } else if (msg.state === "unstarted") {
      // ignore — covers cue/loading transitions
    }
  }

  function onPlaybackBlocked(payload) {
    if (payload?.seq !== SB.engine.seq) return;
    state.isPlaying = false;
    state.isBuffering = false;
    stopLoop();
    renderNowPlaying();
    renderRpQueue();
    updateMediaSession();
    $id("playback-notice-text").textContent = payload.reason === "background"
      ? "Playback could not continue in the background. Your browser/OS may have suspended YouTube. Return here and tap Resume; your tracks are kept."
      : "Your browser blocked playback. Tap Resume to continue this song. Background playback depends on your browser, OS and YouTube.";
    $id("playback-notice").hidden = false;
  }

  function onEngineError(payload) {
    const code = payload && payload.code;
    const seq = payload && payload.seq;
    if (seq !== SB.engine.seq) return;
    state.isBuffering = false;
    const track = state.queue[state.currentIndex];
    if (track && code !== "stall") track.failed = true;
    renderAll();
    if (seq !== SB.engine.seq) return;
    state.consecutiveErrorCount++;
    flash(
      code === 101 || code === 150
        ? "EMBED BLOCKED > SKIP"
        : code === "stall"
          ? "NO RESPONSE > SKIP"
          : "TRACK ERROR > SKIP",
      true,
    );
    if (state.consecutiveErrorCount < Math.max(1, getPlaybackIndices().length)) {
      setTimeout(() => {
        if (seq === SB.engine.seq) nextTrack();
      }, 400);
    } else {
      state.consecutiveErrorCount = 0;
      stopPlayback();
      flash("STREAM UNAVAILABLE");
    }
  }

  /* ============================================================
     WIRING
     ============================================================ */
  function setQueueView(view) {
    if (!QUEUE_VIEWS.includes(view)) return;
    state.queueView = view;
    try {
      root.localStorage.setItem(VIEW_STORAGE_KEY, view);
    } catch (e) {}
    renderLibrary();
  }

  function setLibQuery(q) {
    state.libQuery = String(q || "");
    renderLibrary();
  }

  function setSearchQuery(q) {
    state.searchQuery = String(q || "");
    syncPlaybackScope();
    renderSearch();
    renderRpQueue();
  }

  function wire() {
    const fullscreen = $id("ctl-fullscreen");
    const syncFullscreen = () => {
      const active = !!document.fullscreenElement;
      fullscreen.setAttribute("aria-pressed", String(active));
      fullscreen.setAttribute("aria-label", active ? "Exit fullscreen" : "Enter fullscreen");
      fullscreen.title = active ? "Exit fullscreen" : "Fullscreen";
    };
    fullscreen.onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
        else { flash("FULLSCREEN IS NOT AVAILABLE IN THIS BROWSER"); return; }
        syncFullscreen();
      } catch (e) { flash("BROWSER COULD NOT OPEN FULLSCREEN"); }
    };
    document.addEventListener("fullscreenchange", syncFullscreen);
    root.addEventListener("spotibai:art", () => {
      document.querySelectorAll("[data-album-id]").forEach(el => el.textContent = SB.art.metadataFor?.(el.dataset.albumId)?.album || "—");
      document.querySelectorAll("[data-duration-id]").forEach(el => { const d = SB.art.metadataFor?.(el.dataset.durationId)?.duration; el.textContent = d ? shortTime(d) : "—"; });
    });
    $id("playback-resume").onclick = () => SB.engine.play();
    $id("playback-notice-dismiss").onclick = () => { $id("playback-notice").hidden = true; };
    /* navigation (sidebar + mobile bottom tabs) */
    document.querySelectorAll(".nav-item, .bn-item[data-view]").forEach((btn) => {
      btn.onclick = () => showView(btn.dataset.view);
    });
    $id("brand-home").onclick = (e) => {
      e.preventDefault();
      showView("home");
    };
    $id("lib-nav-queue").onclick = () => showView("library");
    document.querySelectorAll("[data-goto]").forEach((btn) => {
      btn.onclick = () => showView(btn.dataset.goto);
    });
    $id("nav-back").onclick = () => goHistory(-1);
    $id("nav-fwd").onclick = () => goHistory(1);

    /* global search */
    const gs = $id("global-search");
    gs.addEventListener("input", () => {
      const query = gs.value;
      if (state.view !== "search") {
        state.searchQuery = query;
        showView("search");
      } else setSearchQuery(query);
    });
    gs.addEventListener("focus", () => {
      if (state.view !== "search") showView("search");
    });
    gs.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (state.searchQuery) {
          e.preventDefault();
          setSearchQuery("");
          gs.value = "";
        } else gs.blur();
      } else if (e.key === "Enter") {
        e.preventDefault();
        // Enter submits/focuses results, never implicitly plays the first one.
        $id("search-results").querySelector(".tr")?.focus();
      }
    });
    $id("global-search-clear").onclick = (e) => {
      e.preventDefault();
      setSearchQuery("");
      gs.value = "";
      gs.focus();
    };

    /* library toolbar */
    const ls = $id("lib-search");
    ls.addEventListener("input", () => setLibQuery(ls.value));
    ls.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (state.libQuery) {
          e.preventDefault();
          setLibQuery("");
          ls.value = "";
        } else ls.blur();
      }
    });
    document.querySelectorAll(".vs-btn").forEach((btn) => {
      btn.onclick = () => setQueueView(btn.dataset.view);
    });
    $id("btn-select").onclick = () => setSelectionMode(!selectionMode);
    $id("lib-selection-cancel").onclick = () => setSelectionMode(false);
    $id("lib-select-all").onchange = (e) => {
      shownLibraryTracks().forEach((track) => {
        if (e.target.checked) selectedTrackIds.add(track.id);
        else selectedTrackIds.delete(track.id);
      });
      syncSelectionUI();
    };
    $id("lib-add-selected").onclick = () => {
      const tracks = state.queue.filter((track) => selectedTrackIds.has(track.id));
      if (tracks.length) SB.playlists?.openPicker(tracks);
    };
    $id("lib-remove-selected").onclick = () => requestRemoval(state.queue.filter((track) => selectedTrackIds.has(track.id)), true);
    $id("remove-cancel").onclick = () => { closeRemoval(); restoreRemovalFocus(); };
    $id("remove-dialog").addEventListener("cancel", (e) => {
      e.preventDefault(); closeRemoval(); restoreRemovalFocus();
    });
    $id("remove-confirm").onclick = () => {
      const request = pendingRemoval;
      if (!request) return;
      closeRemoval();
      if (request.bulk) { selectionMode = false; selectedTrackIds.clear(); }
      removeTracks(request.tracks);
      restoreRemovalFocus();
    };
    $id("playlist-playback-end").onclick = () => { endPlaylistPlayback(); renderAll(); };
    $id("btn-share").onclick = shareQueue;
    $id("btn-clear").onclick = clearPlaylist;

    /* add modal openers */
    [
      "btn-add-songs",
      "side-add",
      "lib-add",
      "empty-add",
      "search-add",
      "bn-add",
    ].forEach((id) => {
      const btn = $id(id);
      if (btn) btn.onclick = () => openAddModal();
    });
    $id("add-modal-close").onclick = closeAddModal;
    $id("add-modal").addEventListener("click", (e) => {
      if (e.target === $id("add-modal")) closeAddModal();
    });

    /* hero / library play buttons */
    $id("hero-play").onclick = () => primaryPlay();
    $id("lib-play").onclick = () => primaryPlay();
    $id("hero-shuffle").onclick = () => {
      if (!state.isShuffle) toggleShuffle();
      primaryPlay();
    };
    $id("lib-shuffle").onclick = () => {
      if (!state.isShuffle) toggleShuffle();
      primaryPlay();
    };

    /* nowbar controls */
    $id("ctl-play").onclick = togglePlay;
    $id("ctl-next").onclick = nextTrack;
    $id("ctl-prev").onclick = prevTrack;
    $id("ctl-shuffle").onclick = toggleShuffle;
    $id("ctl-repeat").onclick = toggleRepeat;
    $id("ctl-queue").onclick = () => togglePanel("queue");
    $id("ctl-lyrics").onclick = () => togglePanel("lyrics");
    $id("ctl-vol").onclick = () => {
      if (state.volume > 0) setVolume(0);
      else setVolume(lastVolume || 80);
    };

    /* right panel */
    $id("rp-close").onclick = closePanel;
    $id("rp-tab-queue").onclick = () => setRightTab("queue");
    $id("rp-tab-lyrics").onclick = () => setRightTab("lyrics");

    /* sliders */
    makeSlider(
      $id("np-seek"),
      $id("np-seek-fill"),
      $id("np-seek-knob"),
      (ratio, dragging) => {
        isDraggingSeek = dragging;
        if (ratio != null && SB.engine.getDuration() > 0) {
          SB.engine.seekRatio(ratio);
          const { current, duration } = times();
          $id("np-cur").textContent = shortTime(duration * ratio);
          SB.lyrics.updateHighlight();
        }
        if (!dragging) updateProgressUI();
      },
    );
    makeSlider(
      $id("np-vol"),
      $id("np-vol-fill"),
      $id("np-vol-knob"),
      (ratio) => {
        if (ratio != null) setVolume(ratio * 100);
      },
    );

    /* global paste (pocket-mp3-player behavior) */
    document.addEventListener("paste", (e) => {
      if ($id("remove-dialog").open || $id("playlist-dialog").open || $id("liked-dialog").open) return;
      const activeTag = document.activeElement
        ? document.activeElement.tagName
        : "";
      if (activeTag === "TEXTAREA" || activeTag === "INPUT") return;
      const text = (e.clipboardData || root.clipboardData).getData("text");
      if (core.looksLikeYouTubePaste(text)) {
        openAddModal({ links: true });
        const input = $id("bulk-input");
        if (input) input.value = text;
        SB.importer.importYouTubeLinks();
      }
    });

    /* keyboard shortcuts */
    document.addEventListener("keydown", (e) => {
      if ($id("remove-dialog").open || $id("playlist-dialog").open || $id("liked-dialog").open) return;
      const tag = document.activeElement ? document.activeElement.tagName : "";
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (e.key === "Escape" && !$id("add-modal").hidden) {
        closeAddModal();
        return;
      }
      // Native summary/select/file controls inside Add songs must not also
      // trigger player shortcuts (e.g. Space while opening import setup).
      if (typing || !$id("add-modal").hidden) return;
      if (e.key === " " && tag !== "BUTTON") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowRight" && e.shiftKey) {
        e.preventDefault();
        nextTrack();
      } else if (e.key === "ArrowLeft" && e.shiftKey) {
        e.preventDefault();
        prevTrack();
      }
    });

    root.addEventListener("spotibai:player-unavailable", () => {
      pendingPlay = false; // A late connection must not start unexpected audio.
      state.isBuffering = false;
      renderNowPlaying();
      flash("YOUTUBE COULD NOT LOAD — YOUR LIBRARY IS STILL AVAILABLE");
    });

    /* engine events */
    SB.engine.on("ready", () => {
      SB.engine.setVolume(state.volume);
      const current = state.queue[state.currentIndex];
      const wantPlay = pendingPlay;
      pendingPlay = false;
      if (current && getPlaybackIndices().includes(state.currentIndex)) {
        // Pre-cue the current song immediately: metadata + initial buffer
        // load at startup, so the first Play tap starts almost instantly.
        SB.engine.load(current.id, { autoplay: wantPlay });
        updateProgressUI(); // shows the duration before you even press play
        SB.art.refreshTrack(current, () => SB.art.applyImages(current.id));
      }
      if (wantPlay) flash(current ? "NOW PLAYING" : "PLAYER READY");
      renderAll();
      // fetch names for any restored placeholders
      state.queue
        .filter(core.needsMetadata)
        .forEach((t) => SB.importer.fetchTrackMeta(t).then(() => renderAll()));
      if (state.restoredTrackCount > 0) {
        flash(`RESTORED ${state.restoredTrackCount} TRACKS`);
      }
    });
    SB.engine.on("state", onEngineState);
    SB.engine.on("ended", handleTrackEnded);
    SB.engine.on("error", onEngineError);
    SB.engine.on("blocked", onPlaybackBlocked);
    SB.engine.on("status", (s) => flash(s.text, true));

    root.addEventListener("hashchange", () => receiveSharedLink(false));
    root.addEventListener("pagehide", saveQueueNow);
  }

  function primaryPlay() {
    togglePlay();
  }

  /* ============================================================
     BOOT
     ============================================================ */
  function boot() {
    loadSavedQueue();

    let savedView = null;
    try {
      savedView = root.localStorage.getItem(VIEW_STORAGE_KEY);
    } catch (e) {}
    if (QUEUE_VIEWS.includes(savedView)) state.queueView = savedView;

    SB.importer.init(App);
    SB.search.init(App);
    SB.lyrics.init(App);
    SB.visuals.init(App);
    SB.pip.init(App);
    SB.playlists?.init(App);
    SB.likes?.init(App);
    SB.spotifyImport?.init(App);
    wire();
    setupMediaSessionHandlers();
    // Other floating panels follow the real height of wrapping mobile metadata.
    const syncNowbarHeight = () => {
      const height = Math.ceil($id("nowbar").getBoundingClientRect().height);
      if (height > 0) document.documentElement.style.setProperty("--nowbar-h", `${height}px`);
    };
    if (root.ResizeObserver) new root.ResizeObserver(syncNowbarHeight).observe($id("nowbar"));
    else root.addEventListener("resize", syncNowbarHeight);
    syncNowbarHeight();

    const hour = new Date().getHours();
    $id("home-greeting").textContent =
      hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

    showView("home", { push: false });
    setQueueView(state.queueView);
    setVolume(state.volume);
    renderAll();
    resetProgressUI();

    if (state.queue[state.currentIndex]) {
      SB.art.refreshTrack(state.queue[state.currentIndex], () =>
        SB.art.applyImages(state.queue[state.currentIndex].id),
      );
    }
    receiveSharedLink(true);

    if (root.innerWidth > 1100) openPanel("queue");
    updateHistoryButtons();

    // PWA registration and install prompts are handled early by js/install.js.
  }

  /* ============================================================
     PUBLIC API (used by importer / lyrics)
     ============================================================ */
  const App = {
    state,
    playSavedPlaylist,
    isSavedPlaylistActive,
    toggleShuffle,
    showView,
    renderAll,
    playTrack,
    getPlaybackIndices,
    predictNextTrackIndex,
    removeIndex,
    flash,
    times,
    displayCase,
    seekToSeconds,
    openAddModal,
    closeAddModal,
    isLyricsViewVisible,
    togglePlay,
    nextTrack,
    prevTrack,
  };
  root.App = App;
  SB.app = App;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
