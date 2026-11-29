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
  function lookupOfficialArt(track) {
    if (!track || !core.isVideoId(track.id) || core.needsMetadata(track)) {
      return Promise.resolve("");
    }
    if (artCache.has(track.id)) return Promise.resolve(officialArtFor(track.id));
    if (artLookups.has(track.id)) return artLookups.get(track.id);
    if (Date.now() < (artRetryAt.get(track.id) || 0)) {
      return Promise.resolve("");
    }
    const query = core.artSearchQuery(track.title, track.artist);
    if (!query) return Promise.resolve("");

    const id = track.id;
    const pending = (async () => {
      let url = "";
      let reached = false;
      try {
        const reply = await jsonp(
          "https://itunes.apple.com/search?media=music&entity=song&limit=15&term=" +
            encodeURIComponent(`${query.artist} ${query.track}`),
          "callback",
        );
        reached = true;
        url = core.pickItunesArt(reply, query);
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
        } catch (e) {}
      }
      // Save finds and answered misses; skip saving when offline entirely.
      if (url || reached) {
        artCache.delete(id);
        artCache.set(id, { u: url, t: Date.now() });
        saveCache();
      } else {
        artRetryAt.set(id, Date.now() + 60000);
      }
      return url;
    })();

    artLookups.set(id, pending);
    pending.finally(() => artLookups.delete(id));
    return pending;
  }

  /* Called when the current track (re)displays. */
  function refreshTrack(track, onFound) {
    if (!track || !track.id) return Promise.resolve("");
    if (artCache.has(track.id)) {
      prefetchNext(track);
      return Promise.resolve(officialArtFor(track.id));
    }
    return lookupOfficialArt(track).then((url) => {
      if (onFound && url) onFound(url);
      prefetchNext(track);
      return url;
    });
  }

  /* Load (and warm the browser cache for) another track's cover. */
  function prefetchNext(track) {
    if (!track || !track.id || artCache.has(track.id)) return;
    lookupOfficialArt(track).then((url) => {
      if (url) new Image().src = url;
    });
  }

  /* Re-point every art image belonging to `id` at its best URL.
     Images are marked with data-track-id so re-renders are cheap. */
  function applyImages(id) {
    if (!id) return;
    const best = officialArtFor(id);
    if (!best) return;
    document
      .querySelectorAll(`img[data-track-id="${id}"]`)
      .forEach((img) => {
        if (img.dataset.official === "1") return;
        img.dataset.official = "1";
        img.onerror = () => {
          img.dataset.official = "0";
          img.onerror = null;
          img.src = youtubeThumb(id, img.dataset.quality || "hqdefault");
        };
        img.src = best;
      });
  }

  /* Build an <img> (or placeholder) for a track. */
  function makeImg(track, className, quality) {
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
    img.src = official || youtubeThumb(track.id, img.dataset.quality);
    if (official) img.dataset.official = "1";
    img.onerror = () => {
      if (img.dataset.official === "1") {
        img.dataset.official = "0";
        img.src = youtubeThumb(track.id, img.dataset.quality);
      } else {
        img.hidden = true;
      }
    };
    return img;
  }

  loadCache();

  SB.art = {
    makeImg,
    urlFor,
    officialArtFor,
    youtubeThumb,
    refreshTrack,
    prefetchNext,
    applyImages,
    lookupOfficialArt,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
