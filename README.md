# 🎧 SpotiBai

A **Spotify-style music player** with the full functionality of
[pocket-mp3-player](https://github.com/Demz07/pocket-mp3-player) under the hood.

Spotify-like UI (sidebar · home · search · your library · now-playing bar ·
queue & lyrics panel) — pocket-MP3-like brains (YouTube-backed queue, bulk link
import, synced lyrics, shareable queue links). Pure HTML/CSS/JS, no build step,
deploys anywhere static files work.

## ✨ Features

### UI (Spotify replica)
- **Left sidebar** — Home / Search / Your Library, your queue, “Add songs”
- **Home** — greeting hero, queue cards, quick-pick table, empty-state CTA
- **Search** — instant filter across your queue with highlighted matches,
  Enter plays the first result
- **Your Library** — playlist hero header, list / compact / grid views,
  in-queue search, share & clear
- **Now-playing bar** — art, transport, seek, shuffle, repeat, volume,
  queue & lyrics panel toggles
- **Right panel** — “Now playing” queue and full **synced lyrics** view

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
npm test           # 59 unit tests for the pure core logic (node --test)
npm install        # once, for the dev dependency…
npm run smoke      # headless jsdom smoke test of boot/play/import flows
```

`player-core.js` is shared with pocket-mp3-player essentially unchanged, so its
proven test suite runs as-is.

## 📁 Structure

```
index.html            Spotify-style shell (sidebar, views, nowbar, modal)
css/styles.css        Spotify theme (dark surfaces, #1DB954, Figtree)
js/player-core.js     Pure DOM-free logic (ported, tested)
js/engine.js          YouTube IFrame engine + stall watchdog + playlist probe
js/importer.js        Bulk import, oEmbed checks, progress panel, unpacking
js/lyrics.js          LRCLIB search, sync, karaoke/focus views, offsets
js/art.js             iTunes/Deezer official cover lookup + cache
js/app.js             State, transport, views rendering, wiring
scripts/smoke.js      Headless smoke test (mocked YT API)
tests/                Unit tests for player-core.js
```

## 🌐 Deploy (GitHub Pages)

No build step — publish the repository root as a static site
(Settings → Pages → Deploy from a branch → `/ root`).

## 📜 Notes

- Songs are played through the YouTube IFrame API (audio-first, hidden player).
- Lyrics come from [LRCLIB](https://lrclib.net) — free, no key required.
- Queue, view mode, lyrics offsets and options persist in `localStorage`
  (legacy `y2k-mp3:*` keys are migrated automatically).
- Built from the pocket-mp3-player logic by the same author — if you like the
  Y2K hardware widget itself, check it out:
  [Demz07/pocket-mp3-player](https://github.com/Demz07/pocket-mp3-player).
