/* ============================================================
   SpotiBai — service worker (PWA)
   • App shell: precached, cache-first → instant starts + offline
   • Fonts / thumbnails: stale-while-revalidate, size-capped
   • APIs (lyrics, metadata, proxies, YouTube): always network
   ============================================================ */
"use strict";

const VERSION = "v34";
const PREFIX = `spotibai-${VERSION}`;
const SHELL_CACHE = `${PREFIX}-shell`;
const MEDIA_CACHE = `${PREFIX}-media`;

const SHELL = [
  "./",
  "./index.html",
  "./css/styles.css",
  "./js/player-core.js",
  "./js/install.js",
  "./js/player-loader.js",
  "./js/app.js",
  "./js/playlists.js",
  "./js/likes.js",
  "./js/engine.js",
  "./js/importer.js",
  "./js/search.js",
  "./js/spotify-import.js",
  "./js/spotify-callback.js",
  "./spotify-callback.html",
  "./js/lyrics.js",
  "./js/art.js",
  "./js/visuals.js",
  "./js/pip.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-512-maskable.png",
  "./icons/apple-touch-icon.png",
];

/* Never cache: live data endpoints + the YouTube player API itself. */
const NETWORK_ONLY = [
  "api.spotify.com",
  "accounts.spotify.com",
  "lrclib.net",
  "noembed.com",
  "youtube.com/oembed",
  "youtube.com/iframe_api",
  "allorigins.win",
  "piped",
  "nadeko.net",
  "codetabs.com",
  "corsproxy.io",
  "itunes.apple.com",
  "api.deezer.com",
];

/* Worth caching: fonts + artwork thumbnails. */
const MEDIA_HOSTS = [
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "i.ytimg.com",
  "mzstatic.com",
  "wsrv.nl",
];

const MEDIA_CAP = 180;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("spotibai-") && k !== SHELL_CACHE && k !== MEDIA_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function trim(cache, cap) {
  const keys = await cache.keys();
  if (keys.length > cap) {
    // Cache keys come back oldest-first in practice.
    await Promise.all(keys.slice(0, keys.length - cap).map((k) => cache.delete(k)));
  }
}

async function cacheFirst(request) {
  try {
    const cache = await caches.open(SHELL_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
  } catch (e) { /* Private mode/storage denial: retain network access. */ }
  return fetch(request);
}

function staleWhileRevalidate(event) {
  const request = event.request;
  const storage = caches.open(MEDIA_CACHE).catch(() => null);
  const cached = storage.then((cache) => cache?.match(request)).catch(() => undefined);
  const network = fetch(request)
    .then(async (response) => {
      if (response && (response.ok || response.type === "opaque")) {
        // Storage denial/quota exhaustion must not lose a successful image.
        try {
          const cache = await storage;
          if (cache) { await cache.put(request, response.clone()); await trim(cache, MEDIA_CAP); }
        } catch (e) {}
      }
      return response;
    })
    .catch(async () => (await cached) || Response.error());
  // Register lifetime work synchronously, even when returning cached artwork.
  event.waitUntil(network);
  return cached.then((response) => response || network);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  if (NETWORK_ONLY.some((host) => request.url.includes(host) || url.hostname.includes(host))) {
    return; // plain network, never cached
  }

  // Serve the HTML and scripts from the SAME installed shell version.
  // Previously network HTML could load against old cache-first JS/CSS.
  if (url.origin === self.location.origin && request.mode === "navigate" &&
      (url.pathname === new URL("./", self.location.href).pathname ||
       url.pathname === new URL("./index.html", self.location.href).pathname)) {
    event.respondWith(cacheFirst(new Request(new URL("./index.html", self.location.href))));
    return;
  }

  if (url.origin === self.location.origin) {
    const shellURLs = SHELL.map((path) => new URL(path, self.location.href).href);
    // Do not permanently cache arbitrary same-origin URLs or update queries.
    if (shellURLs.includes(url.href)) event.respondWith(cacheFirst(request));
    return;
  }

  if (MEDIA_HOSTS.some((host) => url.hostname.includes(host))) {
    event.respondWith(staleWhileRevalidate(event));
    return;
  }

  // Everything else uses normal browser networking (including blocked embeds).
});
