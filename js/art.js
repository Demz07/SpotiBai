/* ============================================================
   SpotiBai — official album art service
   Ported from pocket-mp3-player: iTunes / Deezer JSONP lookup with a
   localStorage cache. Anything that fails keeps the YouTube thumbnail.
   ============================================================ */
(function (root) {
  "use strict";

  const SB = (root.SB = root.SB || {});
  const core = root.PlayerCore;

  const ART_STORAGE_KEY = "spotibai:art";
  const LEGACY_ART_KEY = "y2k-mp3:art";
  const ART_TIMEOUT_MS = 7000;

  let artCache = new Map();
  const artLookups = new Map(); // video id -> pending Promise<url>
  const artRetryAt = new Map(); // video id -> no retry before (offline)
  let jsonpSeq = 0;
  let running = 0;
  const jobs = [];
  function schedule(id, task, priority) {
    const pending = new Promise((resolve, reject) => {
      const job = { id, task, resolve, reject };
      if (priority) jobs.unshift(job); else jobs.push(job);
    });
    pump(); return pending;
  }
  function pump() {
    while (running < 2 && jobs.length) {
      const job = jobs.shift(); ++running;
      Promise.resolve().then(job.task).then(job.resolve, job.reject).finally(() => { --running; pump(); });
    }
  }
  const observed = new Set();
  let pruneTimer = null;
  const observer = root.IntersectionObserver ? new root.IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      observer.unobserve(entry.target);
      observed.delete(entry.target);
      const track = entry.target._artTrack;
      delete entry.target._artTrack;
      prefetchNext(track);
    }
  }, { rootMargin: "100px" }) : null;

  function loadCache() {
    try {
      artCache = core.parseArtCache(
        root.localStorage.getItem(ART_STORAGE_KEY) ||
          root.localStorage.getItem(LEGACY_ART_KEY),
      );
    } catch (e) {
      artCache = new Map();
    }
  }

  function saveCache() {
    try {
      root.localStorage.setItem(ART_STORAGE_KEY, core.serializeArtCache(artCache));
    } catch (e) {}
  }

  function youtubeThumb(id, quality) {
    return `https://i.ytimg.com/vi/${id}/${quality || "hqdefault"}.jpg`;
  }

  function officialArtFor(id) {
    const e = id && artCache.get(id);
    return e && e.u ? e.u : "";
  }

  /* Best image for a track: official cover, else its video thumbnail. */
  function urlFor(track, quality) {
    if (!track || !track.id) return "";
    return officialArtFor(track.id) || youtubeThumb(track.id, quality);
  }

  /* iTunes and Deezer answer JSONP (no CORS on plain fetch). */
  function jsonp(url, callbackParam) {
    return new Promise((resolve, reject) => {
      const name = `__sbArt${jsonpSeq++}_${Date.now().toString(36)}`;
      const script = document.createElement("script");
      let done = false;
      const finish = (err, data) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        root[name] = () => {};
        setTimeout(() => {
          try {
            delete root[name];
          } catch (e) {}
        }, 30000);
        script.remove();
        if (err) reject(err);
        else resolve(data);
      };
      const timer = setTimeout(() => finish(new Error("timeout")), ART_TIMEOUT_MS);
      root[name] = (data) => finish(null, data);
      script.onerror = () => finish(new Error("network"));
      script.async = true;
      script.src = `${url}&${callbackParam}=${name}`;
      document.head.appendChild(script);
    });
  }

  /* Only a result with the same song name AND artist is accepted. */
  function lookupOfficialArt(track, priority = true) {
    if (!track || !core.isVideoId(track.id) || core.needsMetadata(track)) {
      return Promise.resolve("");
    }
    const query = core.artSearchQuery(track.title, track.artist);
    if (!query) return Promise.resolve("");
    const signature = JSON.stringify(query);
    const cached = artCache.get(track.id);
    const sameQuery = cached && (!cached.q || cached.q === signature);
    const fresh = cached && (cached.u || Date.now() - cached.t < 3 * 24 * 3600 * 1000);
    if (sameQuery && fresh && (!cached.u || typeof cached.album === "string")) return Promise.resolve(officialArtFor(track.id));
    if (cached && (!sameQuery || !fresh)) artCache.delete(track.id); // Metadata corrections and old misses can retry.
    if (artLookups.has(track.id)) {
      if (priority) { const i = jobs.findIndex(job => job.id === track.id); if (i > 0) jobs.unshift(...jobs.splice(i, 1)); }
      return artLookups.get(track.id);
    }
    if (Date.now() < (artRetryAt.get(track.id) || 0)) return Promise.resolve("");

    const id = track.id;
    const pending = schedule(id, async () => {
      let url = "", album = "", duration = 0;
      let reached = false;
      try {
        const reply = await jsonp(
          "https://itunes.apple.com/search?media=music&entity=song&limit=15&term=" +
            encodeURIComponent(`${query.artist} ${query.track}`),
          "callback",
        );
        reached = true;
        url = core.pickItunesArt(reply, query);
        if (url) {
          const match = reply.results.find(r => core.isSameSongName(r.trackName, query.track) && core.isSameSongName(r.artistName, query.artist) && core.upscaleItunesArt(r.artworkUrl100 || r.artworkUrl60, 600) === url);
          album = match?.collectionName || "";
          duration = Number(match?.trackTimeMillis) / 1000 || 0;
        }
      } catch (e) {}
      if (!url) {
        try {
          const reply = await jsonp(
            "https://api.deezer.com/search?output=jsonp&limit=15&q=" +
              encodeURIComponent(
                `artist:"${query.artist}" track:"${query.track}"`,
              ),
            "callback",
          );
          if (reply && !reply.error) reached = true;
          url = core.pickDeezerArt(reply, query);
          if (url) {
            const match = reply.data.find(r => core.isSameSongName(r.title_short || r.title, query.track) && core.isSameSongName(r.artist?.name, query.artist) && [r.album?.cover_xl, r.album?.cover_big, r.album?.cover_medium].includes(url));
            album = match?.album?.title || ""; duration = Number(match?.duration) || 0;
          }
        } catch (e) {}
      }
      // Save finds and answered misses; skip saving when offline entirely.
      if (url || reached) {
        artCache.delete(id);
        artCache.set(id, { u: url, t: Date.now(), q: signature, album: String(album).slice(0, 200), duration });
        saveCache();
        if (url) applyImages(id);
        root.dispatchEvent(new root.CustomEvent("spotibai:art", { detail: { id } }));
        SB.pip?.refresh?.();
      } else {
        artRetryAt.set(id, Date.now() + 60000);
      }
      return url;
    }, priority);

    artLookups.set(id, pending);
    pending.then(() => artLookups.delete(id), () => artLookups.delete(id));
    return pending;
  }

  /* Called when the current track (re)displays. */
  function refreshTrack(track, onFound) {
    if (!track || !track.id) return Promise.resolve("");
    return lookupOfficialArt(track).then((url) => {
      if (url) { applyImages(track.id); if (onFound) onFound(url); }
      prefetchNext(track);
      return url;
    });
  }

  /* Load (and warm the browser cache for) another track's cover. */
  function prefetchNext(track) {
    if (!track || !track.id) return;
    lookupOfficialArt(track, false).then((url) => {
      if (url) new Image().src = url;
    });
  }

  function setOfficial(img, id, url) {
    if (img.dataset.failedOfficial === url) return;
    img.dataset.official = "1";
    img.dataset.officialUrl = url;
    img.hidden = false;
    let proxy = false;
    img.onerror = () => {
      if (img.dataset.officialOnly === "1" && !proxy) {
        proxy = true;
        img.src = `https://wsrv.nl/?url=${encodeURIComponent(url)}&w=600&h=600&fit=cover&output=jpg`;
        return;
      }
      img.dataset.failedOfficial = url;
      img.dataset.official = "0";
      img.onerror = () => { img.hidden = true; };
      if (img.dataset.officialOnly === "1") { img.hidden = true; img.removeAttribute("src"); }
      else img.src = youtubeThumb(id, img.dataset.quality || "hqdefault");
    };
    img.src = url;
  }

  /* An adopted Document PiP image lives in a separate document. Update both. */
  function applyImages(id) {
    if (!id) return;
    const best = officialArtFor(id);
    if (!best) return;
    const documents = new Set([document, SB.pip?.getDocument?.()].filter(Boolean));
    for (const doc of documents) doc.querySelectorAll(`img[data-track-id="${id}"]`).forEach(img => {
      // The desktop mirror takes its source from np-art, including its fallback.
      if (img.dataset.mirrorCurrent === "1") return;
      if (img.dataset.official !== "1" || img.dataset.officialUrl !== best) setOfficial(img, id, best);
    });
  }

  /* Build an <img> (or placeholder) for a track. */
  function makeImg(track, className, quality, options = {}) {
    const img = document.createElement("img");
    img.className = className;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.draggable = false;
    if (!track || !track.id) {
      img.hidden = true;
      return img;
    }
    img.dataset.trackId = track.id;
    img.dataset.quality = quality || "hqdefault";
    const official = officialArtFor(track.id);
    img.dataset.officialOnly = options.officialOnly ? "1" : "0";
    if (official) setOfficial(img, track.id, official);
    else if (!options.officialOnly) {
      img.src = youtubeThumb(track.id, img.dataset.quality);
      img.onerror = () => { img.hidden = true; };
    } else img.hidden = true;
    if (options.officialOnly) refreshTrack(track);
    else if (observer) {
      img._artTrack = { ...track }; observed.add(img); observer.observe(img);
      if (pruneTimer === null) pruneTimer = root.setTimeout(() => {
        pruneTimer = null;
        for (const pending of observed) if (!pending.isConnected) {
          observer.unobserve(pending); observed.delete(pending); delete pending._artTrack;
        }
      }, 50);
    }
    return img;
  }

  loadCache();

  SB.art = {
    makeImg,
    urlFor,
    officialArtFor,
    metadataFor: id => { const entry = artCache.get(id); return { album: entry?.album || "", duration: entry?.duration || 0 }; },
    youtubeThumb,
    refreshTrack,
    prefetchNext,
    applyImages,
    lookupOfficialArt,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
