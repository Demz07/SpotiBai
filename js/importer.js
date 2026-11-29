/* ============================================================
   SpotiBai — bulk import service
   Ported from pocket-mp3-player: YouTube link / playlist / radio-mix
   importer with oEmbed metadata checks and the progress panel.
   ============================================================ */
(function (root) {
  "use strict";

  const SB = (root.SB = root.SB || {});
  const core = root.PlayerCore;

  let App = null; // set by init()

  const IMPORT_REASON = {
    blocked: "EMBED OFF / PRIVATE",
    missing: "DELETED / NOT FOUND",
  };

  let importJob = null;
  let importHideTimer = null;

  /* ---------------- helpers on the app ---------------- */
  function queue() {
    return App.state.queue;
  }

  function hasId(id) {
    return queue().some((t) => t.id === id);
  }

  function placeholderTrack(id, artistLabel) {
    return {
      id,
      title: `TRACK ${id.slice(0, 5)}`,
      artist: artistLabel || "LOADING...",
    };
  }

  /* ---------------- metadata ---------------- */
  /* Looks up title/artist (and thereby checks the video can be embedded).
     Resolves to "ok" | "blocked" | "missing" | "unknown". */
  async function fetchTrackMeta(track) {
    const watchUrl = `https://www.youtube.com/watch?v=${track.id}`;
    let verdict = null;
    try {
      const res = await fetch(
        `https://noembed.com/embed?url=${watchUrl}`,
      );
      if (res.ok) {
        const data = await res.json();
        if (data && data.title) {
          applyTrackMeta(track, data);
          return "ok";
        }
        if (data && data.error) {
          verdict = core.classifyMetaFailure(0, data.error);
        }
      }
    } catch (e) {}
    try {
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${watchUrl}&format=json`,
      );
      if (res.ok) {
        const data = await res.json();
        if (data && data.title) {
          applyTrackMeta(track, data);
          return "ok";
        }
      } else {
        const v = core.classifyMetaFailure(res.status, "");
        if (v) return v;
      }
    } catch (e) {}
    return verdict || "unknown";
  }

  function applyTrackMeta(track, data) {
    const parsed = core.parseTrackTitle(data.title, data.author_name);
    track.artist = parsed.artist;
    track.title = parsed.title;
    App.renderAll();
  }

  /* ---------------- import job / progress ---------------- */
  function newImportJob() {
    return {
      active: 0,
      expected: 0,
      ok: 0,
      blocked: 0,
      missing: 0,
      unknown: 0,
      duplicates: 0,
      removed: 0,
      playlistsPending: 0,
      playlistsFailed: 0,
      finished: false,
      problems: [],
    };
  }

  function beginImport() {
    if (!importJob || importJob.finished) importJob = newImportJob();
    importJob.active++;
    clearTimeout(importHideTimer);
    App.openAddModal({ import: true });
    renderImportProgress();
    return importJob;
  }

  function endImport(job) {
    job.active = Math.max(0, job.active - 1);
    if (job.active > 0 || job !== importJob) return;
    job.finished = true;
    renderImportProgress();
    const view = core.importProgressView(job);
    App.flash(view.lcd);
    if (
      view.tone === "ok" ||
      (view.tone === "warn" && !job.problems.length)
    ) {
      importHideTimer = setTimeout(hideImportProgress, 7000);
    }
  }

  function hideImportProgress() {
    clearTimeout(importHideTimer);
    const panel = document.getElementById("import-progress");
    if (panel) panel.hidden = true;
  }

  function el(id) {
    return document.getElementById(id);
  }

  function renderImportProgress() {
    const job = importJob;
    const panel = el("import-progress");
    if (!job || !panel) return;
    const view = core.importProgressView(job);
    panel.hidden = false;
    panel.className = `import-progress tone-${view.tone}`;
    const set = (id, fn) => {
      const node = el(id);
      if (node) fn(node);
    };
    set("ip-label", (n) => (n.textContent = view.label));
    set("ip-count", (n) => (n.textContent = view.count));
    set("ip-bar", (n) => {
      n.classList.toggle("busy", view.busy);
      n.setAttribute("aria-valuenow", String(Math.round(view.percent)));
    });
    ["ok", "bad", "unknown"].forEach((k) =>
      set(`ip-seg-${k}`, (n) => (n.style.width = `${view.segments[k]}%`)),
    );
    set("ip-chips", (n) => {
      n.textContent = "";
      view.chips.forEach((c) => {
        const chip = document.createElement("span");
        chip.className = `ip-chip ${c.kind}`;
        chip.textContent = c.text;
        n.appendChild(chip);
      });
    });
    set("ip-problems", (n) => {
      n.textContent = "";
      job.problems.forEach(({ track, verdict }) => {
        const li = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = core.needsMetadata(track)
          ? `VIDEO ${track.id}`
          : `${track.artist} - ${track.title}`;
        const why = document.createElement("span");
        why.textContent = IMPORT_REASON[verdict] || "CAN'T PLAY";
        li.append(name, why);
        n.appendChild(li);
      });
    });
    const stillQueued = job.problems.filter((p) =>
      queue().includes(p.track),
    ).length;
    set("ip-actions", (n) => (n.hidden = !job.finished || !stillQueued));
    if (!job.finished) App.flash(view.lcd, true);
  }

  /* Drops the songs that can't play; the panel reports what stayed. */
  function removeImportProblems() {
    const job = importJob;
    if (!job) return;
    const bad = new Set(job.problems.map((p) => p.track));
    for (let i = queue().length - 1; i >= 0; i--) {
      if (bad.has(queue()[i])) App.removeIndex(i);
    }
    const removed = job.blocked + job.missing;
    job.expected = Math.max(0, job.expected - removed);
    job.removed += removed;
    job.blocked = 0;
    job.missing = 0;
    job.problems = [];
    renderImportProgress();
    App.flash(
      `REMOVED ${removed} BAD TRACK${removed === 1 ? "" : "S"}`,
    );
    clearTimeout(importHideTimer);
    importHideTimer = setTimeout(hideImportProgress, 7000);
  }

  /* ---------------- checking ---------------- */
  async function checkNewTracks(tracks, job) {
    const checkOne = async (track) => {
      track.checking = true;
      App.renderAll();
      const verdict = await fetchTrackMeta(track);
      track.checking = false;
      if (verdict === "blocked" || verdict === "missing") {
        track.failed = true;
        job.problems.push({ track, verdict });
        job[verdict]++;
      } else {
        job[verdict === "ok" ? "ok" : "unknown"]++;
      }
      App.renderAll();
      renderImportProgress();
    };
    const batchSize = 6;
    for (let i = 0; i < tracks.length; i += batchSize) {
      await Promise.allSettled(
        tracks.slice(i, i + batchSize).map(checkOne),
      );
    }
  }

  /* ---------------- playlist / mix unpacking ---------------- */
  async function unpackViaPublicAPIs(listId) {
    if (!listId.startsWith("RD")) {
      try {
        const rssUrl = `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(listId)}`;
        const proxyRss = `https://api.allorigins.win/raw?url=${encodeURIComponent(rssUrl)}`;
        const res = await fetch(proxyRss);
        if (res.ok) {
          const xml = await res.text();
          const ids = [
            ...xml.matchAll(
              /<yt:videoId>([a-zA-Z0-9_-]{11})<\/yt:videoId>/g,
            ),
          ].map((m) => m[1]);
          if (ids.length > 0) return [...new Set(ids)];
        }
      } catch (e) {}
    }

    const apiTargets = [
      `https://api.piped.private.coffee/playlists/${listId}`,
      `https://pipedapi.kavin.rocks/playlists/${listId}`,
      listId.startsWith("RD")
        ? `https://inv.nadeko.net/api/v1/mixes/${listId}`
        : `https://inv.nadeko.net/api/v1/playlists/${listId}`,
    ];

    for (const api of apiTargets) {
      try {
        const res = await fetch(api);
        if (!res.ok) continue;
        const data = await res.json();
        const streamList = data.relatedStreams || data.videos || [];
        const ids = streamList
          .map((item) => {
            if (item.videoId) return item.videoId;
            if (item.url) {
              const m = item.url.match(/v=([a-zA-Z0-9_-]{11})/);
              return m ? m[1] : null;
            }
            return null;
          })
          .filter(Boolean);
        if (ids.length > 0) return [...new Set(ids)];
      } catch (e) {}
    }
    return [];
  }

  async function unpackViaYouTubePage(listId, seedId) {
    const targetUrl = seedId
      ? `https://www.youtube.com/watch?v=${seedId}&list=${listId}`
      : `https://www.youtube.com/playlist?list=${listId}`;

    const proxies = [
      `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
      `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(targetUrl)}`,
      `https://corsproxy.io/?${encodeURIComponent(targetUrl)}`,
    ];

    for (const proxy of proxies) {
      try {
        const res = await fetch(proxy);
        if (!res.ok) continue;
        const html = await res.text();
        const ids = [];
        const seen = new Set();

        const panelRegex =
          /"(?:playlistPanelVideoRenderer|playlistVideoRenderer)"\s*:\s*\{[^{}]*?"videoId"\s*:\s*"([a-zA-Z0-9_-]{11})"/g;
        let match;
        while ((match = panelRegex.exec(html)) !== null) {
          if (!seen.has(match[1])) {
            seen.add(match[1]);
            ids.push(match[1]);
          }
        }

        if (ids.length < 2) {
          const watchRegex =
            /"watchEndpoint"\s*:\s*\{\s*"videoId"\s*:\s*"([a-zA-Z0-9_-]{11})"\s*,\s*"playlistId"\s*:\s*"([^"]+)"/g;
          while ((match = watchRegex.exec(html)) !== null) {
            if (!seen.has(match[1])) {
              seen.add(match[1]);
              ids.push(match[1]);
            }
          }
        }

        if (ids.length > 0) return ids.slice(0, 35);
      } catch (e) {}
    }
    return [];
  }

  async function resolveAndQueuePlaylist(listId, seedId, job) {
    const wasEmpty = queue().length === 0;
    let addedCount = 0;
    let seedCheck = Promise.resolve();
    job.playlistsPending++;
    renderImportProgress();

    if (seedId && !hasId(seedId)) {
      const seedTrack = placeholderTrack(seedId, "LOADING MIX...");
      queue().push(seedTrack);
      addedCount++;
      job.expected++;
      App.renderAll();
      if (wasEmpty) App.playTrack(0);
      seedCheck = checkNewTracks([seedTrack], job);
    } else if (seedId) {
      job.duplicates++;
    }

    let extractedIds = [];
    try {
      extractedIds = await unpackViaPublicAPIs(listId);
      if (extractedIds.length < 2) {
        const pageIds = await unpackViaYouTubePage(listId, seedId);
        extractedIds = [...new Set([...extractedIds, ...pageIds])];
      }
      if (extractedIds.length < 2) {
        const probeIds = await SB.engine.probePlaylist(listId);
        extractedIds = [...new Set([...extractedIds, ...probeIds])];
      }
    } catch (e) {}

    const newTracks = [];
    for (const vid of extractedIds) {
      if (!core.isVideoId(vid) || vid === seedId) continue;
      if (hasId(vid)) {
        job.duplicates++;
        continue;
      }
      const trk = placeholderTrack(vid);
      queue().push(trk);
      newTracks.push(trk);
      addedCount++;
    }

    job.playlistsPending--;
    if (extractedIds.length === 0 && !seedId) job.playlistsFailed++;
    job.expected += newTracks.length;
    App.renderAll();

    if (wasEmpty && queue().length > 0 && addedCount > 0 && !seedId) {
      App.playTrack(0);
    }

    await Promise.all([seedCheck, checkNewTracks(newTracks, job)]);
    return addedCount;
  }

  /* ---------------- entry points ---------------- */
  async function importYouTubeLinks() {
    const input = el("bulk-input");
    if (!input) return;
    const raw = input.value.trim();
    if (!raw) {
      App.flash("PASTE LINKS FIRST");
      return;
    }
    const { videoIds, playlists } = core.parseBulkInput(raw);
    if (videoIds.length === 0 && playlists.length === 0) {
      App.flash("INVALID YOUTUBE LINK");
      return;
    }
    input.value = "";
    await importTracks(videoIds, playlists);
  }

  /* Adds songs (and opens playlists) through the progress panel.
     opts.shared: from a share link — never interrupt what's playing. */
  async function importTracks(videoIds, playlists, opts) {
    opts = opts || {};
    const job = beginImport();
    try {
      const wasEmpty = queue().length === 0;
      const newDirectTracks = [];

      for (const id of videoIds) {
        if (!core.isVideoId(id)) continue;
        if (hasId(id)) {
          job.duplicates++;
          continue;
        }
        const metadata = opts.metadata && opts.metadata[id];
        const trk = metadata
          ? { id, title: metadata.title, artist: metadata.artist }
          : placeholderTrack(id);
        queue().push(trk);
        newDirectTracks.push(trk);
      }
      job.expected += newDirectTracks.length;

      App.renderAll();

      if (opts.shared || opts.enqueueOnly) {
        if (wasEmpty && queue().length > 0) {
          App.playTrack(0, { autoplay: false });
        }
      } else if (wasEmpty && queue().length > 0) {
        App.playTrack(0);
      } else if (newDirectTracks.length === 1 && playlists.length === 0) {
        App.playTrack(queue().length - 1);
      }

      const directCheck = checkNewTracks(newDirectTracks, job);
      for (const pl of playlists) {
        await resolveAndQueuePlaylist(pl.listId, pl.seedId, job);
      }
      await directCheck;
    } finally {
      endImport(job);
    }
  }

  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        const input = el("bulk-input");
        if (input) input.value = text;
        await importYouTubeLinks();
      } else {
        App.flash("CLIPBOARD EMPTY");
      }
    } catch (e) {
      const input = el("bulk-input");
      if (input) input.focus();
      App.flash("LONG-PRESS TO PASTE");
    }
  }

  async function loadSampleRadioMix() {
    const input = el("bulk-input");
    if (input) {
      input.value =
        "https://youtube.com/playlist?list=RDUqyT8IEBkvY&playnext=1&si=VX2nDVPWvaFvjjEV";
      await importYouTubeLinks();
    }
  }

  function init(app) {
    App = app;
    const close = el("ip-close");
    if (close) close.onclick = hideImportProgress;
    const removeBad = el("ip-remove-bad");
    if (removeBad) removeBad.onclick = removeImportProblems;
    const loadBtn = el("btn-load-links");
    if (loadBtn) loadBtn.onclick = () => importYouTubeLinks();
    const pasteBtn = el("btn-paste-clip");
    if (pasteBtn) pasteBtn.onclick = () => pasteFromClipboard();
    const mixBtn = el("btn-rd-mix");
    if (mixBtn) mixBtn.onclick = () => loadSampleRadioMix();
    // Ctrl/Cmd+Enter in the textarea imports.
    const input = el("bulk-input");
    if (input) {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          importYouTubeLinks();
        }
      });
    }
  }

  SB.importer = {
    init,
    importTracks,
    importYouTubeLinks,
    pasteFromClipboard,
    loadSampleRadioMix,
    fetchTrackMeta,
    hideImportProgress,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
