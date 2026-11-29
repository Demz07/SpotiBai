/* ============================================================
   SpotiBai — service worker (PWA)
   • App shell: precached, cache-first → instant starts + offline
   • Fonts / thumbnails: stale-while-revalidate, size-capped
   • APIs (lyrics, metadata, proxies, YouTube): always network
   ============================================================ */
"use strict";

const VERSION = "v24";
const PREFIX = `spotibai-${VERSION}`;
const SHELL_CACHE = `${PREFIX}-shell`;
const MEDIA_CACHE = `${PREFIX}-media`;

const SHELL = [
  "./",
  "./index.html",
  "./css/styles.css",
  "./js/player-core.js",
  "./js/install.js",
  "./js/app.js",
  "./js/playlists.js",
  "./js/engine.js",
  "./js/importer.js",
  "./js/search.js",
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
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    const cache = await caches.open(SHELL_CACHE);
    cache.put(request, response.clone());
  }
  return response;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(MEDIA_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response && (response.ok || response.type === "opaque")) {
        cache.put(request, response.clone()).then(() => trim(cache, MEDIA_CAP));
      }
      return response;
    })
    .catch(() => cached);
  return cached || network;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  if (NETWORK_ONLY.some((host) => request.url.includes(host) || url.hostname.includes(host))) {
    return; // plain network, never cached
  }

  // Navigations → cached app shell (works offline after first visit).
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => response)
        .catch(async () => (await caches.match("./index.html")) || caches.match("./")),
    );
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (MEDIA_HOSTS.some((host) => url.hostname.includes(host))) {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  // Anything else: network, fall back to cache when offline.
  event.respondWith(fetch(request).catch(() => caches.match(request)));
});
