# 🎧 SpotiBai

A **Spotify-style music player** with the full functionality of
[pocket-mp3-player](https://github.com/Demz07/pocket-mp3-player) under the hood.

Spotify-like UI (sidebar · mobile bottom tabs · home · search · your library ·
now-playing bar · queue & lyrics panel) — pocket-MP3-like brains
(YouTube-backed queue, bulk link import, synced lyrics, shareable queue links).
Pure HTML/CSS/JS, no build step, deploys anywhere static files work — and
installs as a PWA.

## ✨ Features

### UI (Spotify replica)
- **Left sidebar** — Home / Search / Your Library, your queue, “Add songs”
- **Home** — greeting hero with a live queue-art collage, queue cards,
  quick-pick table, empty-state CTA. The collage crossfades through the whole
  queue and pauses when the tab/Home view is hidden or reduced motion is enabled
- **Desktop floating player** — a draggable in-page mini-player (desktop widths
  ≥1000px), with shared play/pause, previous/next, seeking and synced/plain
  lyrics. Choose spinning **Vinyl**, **Square**, or **Hidden** artwork. Click
  a synced lyric to seek; drag the header or focus it and use arrow keys to move.
  Close with ×/Escape and reopen with the floating-player icon in the bottom bar.
  Artwork style, visibility and position are saved on this device. This stays
  inside the browser tab; it is not an OS-level always-on-top window
- **Search** — instant filter across your queue with highlighted matches,
  Enter plays the first result
- **Your Library** — playlist hero header, list / compact / grid views,
  in-queue search, share & clear
- **Now-playing bar** — art, transport, seek, shuffle, repeat, volume,
  queue & lyrics panel toggles
- **Right panel** — “Now playing” queue and full **synced lyrics** view
- **Bottom tab bar** — native-app style navigation on phones: Home · Search ·
  Library · Add, with safe-area (notch) support; the sidebar takes over on
  desktop

### PWA, speed & motion
- **Installable PWA** — web app manifest, generated icons, standalone display;
  a service worker caches the app shell for **instant startup** and offline
  use (live data — lyrics, metadata, playback — always hits the network)
- **Faster first play** — the YouTube API script loads deferred in parallel
  with the page, and the current song is pre-cued the moment the player is
  ready, so the first Play tap starts almost immediately
- **Smooth transitions** — View Transitions API crossfades between views
  (where supported), slide-in right panel and tab fades — all respecting
  `prefers-reduced-motion`

### Functionality (ported from pocket-mp3-player)
- **YouTube playback engine** — IFrame API, stall watchdog
  (nudge → reconnect → skip), embed-blocked/unavailable tracks are marked and
  auto-skipped
- **Bulk import** — paste any mix of YouTube links, `youtu.be`, Shorts, embeds,
  playlists (`list=PL…`) and radio mixes (`list=RD…`); paste anywhere on the page
- **Import progress** — checks each song via oEmbed (OK / can’t play / not
  checked), with one-click removal of broken tracks
- **Playlist unpacking** — RSS feed, public Piped/Invidious APIs, proxied page
  scrape and the iframe probe (same fallback chain as the original)
- **Queue** — persisted to `localStorage`, accent-insensitive search with
  highlighting, per-row remove, duplicate protection
- **Transport** — shuffle “bag” (every song plays once before repeating),
  history-aware previous, repeat-one, ENDED fallback for throttled tabs
- **Lyrics** — LRCLIB synced lyrics, Scroll / Focus / Karaoke views, tap-to-sync
  offset per song, size & align options, prefetching the next song’s lyrics
- **Album art** — official covers via iTunes/Deezer lookups with caching,
  falling back to video thumbnails
- **Share links** — the whole queue travels inside the URL (`#share=1…`), no
  server needed
- **Extras** — Media Session metadata/controls, global paste handler,
  keyboard: `Space` play/pause, `Shift+←/→` prev/next

## 🚀 Quick start

```bash
npm start          # serves http://localhost:8000
```

or open `index.html` through any static server (required for the YouTube
player — `file://` won’t do).

## 🧪 Tests

```bash
npm install        # once, for the jsdom dev dependency
npm test           # core, engine and visual/mini-player regression tests
npm run smoke      # headless jsdom smoke test of boot/play/import flows
```

`player-core.js` is shared with pocket-mp3-player essentially unchanged, so its
proven test suite runs as-is.

## 📁 Structure

```
index.html            Spotify-style shell (sidebar, views, nowbar, bottom nav)
css/styles.css        Spotify theme (dark surfaces, #1DB954, Figtree)
manifest.webmanifest  PWA manifest (standalone, icons, theme color)
sw.js                 Service worker: app-shell cache + offline fallback
icons/                PWA icons (192/512/maskable/apple-touch)
js/player-core.js     Pure DOM-free logic (ported, tested)
js/engine.js          YouTube IFrame engine + stall watchdog + playlist probe
js/importer.js        Bulk import, oEmbed checks, progress panel, unpacking
js/lyrics.js          LRCLIB search, sync, karaoke/focus views, offsets
js/art.js             iTunes/Deezer official cover lookup + cache
js/visuals.js         Animated queue collage + desktop floating player
js/app.js             State, transport, views rendering, wiring, SW registration
scripts/smoke.js      Headless smoke test (mocked YT API)
scripts/make-icons.js Regenerates icons/*.png in pure Node (no dependencies)
tests/                Core, playback engine and visual/mini-player tests
```

## 🌐 Deploy (GitHub Pages)

No build step — publish the repository root as a static site
(Settings → Pages → Deploy from a branch → `/ root`).

Live at **[demz07.github.io/SpotiBai](https://demz07.github.io/SpotiBai/)** —
open it on your phone and use “Add to Home Screen” to install it.

## 📜 Notes

- Songs are played through the YouTube IFrame API (audio-first, hidden player).
- Lyrics come from [LRCLIB](https://lrclib.net) — free, no key required.
- Queue, view mode, lyrics offsets and options persist in `localStorage`
  (legacy `y2k-mp3:*` keys are migrated automatically).
- Built from the pocket-mp3-player logic by the same author — if you like the
  Y2K hardware widget itself, check it out:
  [Demz07/pocket-mp3-player](https://github.com/Demz07/pocket-mp3-player).
