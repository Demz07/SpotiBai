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
  queue. The library’s hero artwork uses the same animated collage, cycling
  through every library track rather than only the first four. Collages pause
  outside Home/Library, when the tab is hidden, or when reduced motion is enabled;
  an empty library keeps its record-icon fallback
- **Cross-tab floating player (Picture-in-Picture)** — use **Float** on the
  phone bottom bar or the Picture-in-Picture icon on tablet/desktop. Choose
  **Vinyl**, **Square**, or **No cover**, and choose **Show lyrics / Hide lyrics**
  under **Lyrics visibility**, then tap **Open floating window**. For lyrics only,
  choose **No cover** with **Show lyrics**.
  Choose **Window layout → Portrait** (stacked lyrics below) or **Landscape**
  (lyrics at the side). Desktop Document PiP also has a layout selector inside
  the window; the choice is saved and shared with the launcher. A small local
  SpotiBai logo and brand name appear in both the desktop window and mobile
  video PiP, without a network-dependent branding image.
  Desktop opens compactly (280×460 portrait, 500×300 landscape, subject to
  browser minimums). Resize the window freely: artwork, typography, spacing,
  transport controls and lyric viewport adapt to the floating window's own
  width/height, not the source tab. Lyrics use remaining space and keep their
  saved S/M/L proportions and alignment. At extremely small sizes, scrolling
  keeps controls reachable rather than hiding them or making text illegible.
  Native mobile PiP scales the complete rendered frame when resized; websites
  cannot request the system overlay's pixel size or receive its resize dimensions.
  Switch tabs/apps, or move the browser-managed window to another monitor.
  Document PiP keeps the interactive controls and clickable synced lyrics;
  its **Show lyrics / Hide lyrics** button changes the display inside the floating
  desktop window, without stopping playback. The preference is saved on this
  device and also used by the launcher and video PiP. Showing lyrics again
  catches up to the current song/time. **Desktop floating lyrics also follow the
  existing saved Lyrics display panel**: Scroll / Focus / Karaoke, S / M / L,
  and Left / Center. Change those settings in the main lyrics panel; they apply
  live to the floating window and persist through the same saved settings (no
  separate PiP style preference). Focus shows the previous/current/next lines;
  Karaoke uses the shared clock and sync offset for character-progress shading.
  Floating lyrics auto-highlight and follow the synced line without visible
  scrollbars (including the surrounding desktop PiP window). Wheel/touch/keyboard
  browsing still works, briefly pausing auto-follow for five seconds before it
  resumes. Untimed/plain lyrics remain readable text rather than simulated karaoke.
  Video PiP uses native/system playback
  controls instead of clickable HTML controls.
- **No duplicate desktop overlay** — the old in-tab mini-player toggle is
  removed. The shared player is only shown inside Document PiP; artwork style
  is still saved on this device.
- **YouTube search in Add songs** — search by song/artist, inspect video titles,
  channels and durations, then **+ Add** a result without interrupting playback.
  Duplicate tracks are marked **In queue**. Link/playlist import remains available.
  This static site uses public proxy/search APIs (YouTube HTML, then
  Piped/Invidious fallbacks); queries are sent to those services. If they are
  blocked, rate-limited or offline, the UI offers retry/direct YouTube search
  and link import instead of inventing results. No API key is embedded.
- **Search** — instant queue filtering with highlighted matches. Typing, editing,
  no-result queries and pressing Enter in the search field never load, pause,
  seek or replace the current song or its queue/playlist traversal. Enter only
  focuses the results; click/tap a result or use its Play button/keyboard action
  to choose what plays. Selecting a result captures that query as a temporary
  next/previous/shuffle scope. Further typing only changes displayed results,
  not the selected playback scope. Leaving Search or clearing the query restores
  the underlying queue without restarting the current song. Browsing Search
  does not exit a saved playlist; choosing a result does. The original queue,
  order and normal shuffle/history are preserved. YouTube discovery in **Add
  songs** remains a separate explicit search-and-enqueue flow.
- **Simple dark UI** — neutral black/charcoal surfaces, white active navigation
  without glow, flat icon actions, local SVG icons, compact search guidance,
  and a two-method Add songs dialog
  (YouTube discovery or link import). Mobile controls stay touch-friendly and
  the dialog scrolls with the available viewport, including shorter screens. Reduced-motion/transparency preferences are respected.
- **Your Library** — playlist collage artwork (centered above the title on
  phones), thumbnail / grid views, a dedicated filter/view row, and compact
  icon actions for select / share / clear / add beside shuffle and green Play.
  Every icon action keeps an accessible label and tooltip.
  The plain list option is removed; an old saved list preference safely becomes
  thumbnail view, while saved grid choices remain unchanged.
- **Your own playlists** — in Library, choose **Create playlist**, or use a song's
  **three-dot options → Add to playlist**. In bulk selection, choose songs (even
  across Library filters), then **Add to playlist** to use an existing playlist
  or create one with all selected songs. Songs are copied in queue order,
  duplicates are skipped, and selection/playback/queue remain unchanged. If all
  new songs cannot fit the 500-song limit, nothing is added; choose another or
  create a new playlist instead. The picker lists saved playlists and
  lets you **Create & add song** in one step. Duplicate songs are prevented.
  Playlists store independent song snapshots locally on this device/browser
  (not cloud-synced); removing a queue song does not remove it from playlists.
  Open a playlist card to play it, remove a song, or delete the playlist, with
  confirmation for removals. **Play playlist** keeps your main queue and adds
  only missing songs, then next/previous/shuffle follow the playlist's saved
  order/scope. Choose **Use full queue**, select a queue song, or choose a Search
  result to leave that playback scope. Editing/deleting a playlist does not interrupt
  an already-playing snapshot. Playlists persist on reload; active playback
  scope does not. Up to 100 playlists, 500 songs each, and 80-character names;
  storage/quota errors are shown rather than pretending the save succeeded.
  Clearing site data removes these local playlists. A full 500-song queue must
  have space available before songs missing from a playlist can be played.
- **Playlist artwork** — each saved-playlist card rotates through its songs'
  thumbnails with a crossfade and swipeable card rail. The playlist detail view
  has a cover-to-background fade above its name and a thumbnail beside each
  song's separate title/artist lines. One shared timer keeps at most two images
  per carousel; off-route/offscreen cards and hidden tabs do not advance.
  Cover rotation respects reduced-motion preferences; no pause controls clutter
  the Library or playlist header.
  Official artwork falls back to video thumbnails and then a neutral music icon.
- **Now-playing bar** — readable wrapping title/artist metadata with cover art,
  transport, seek, shuffle, repeat, volume, queue & lyrics toggles. Phones/tablets
  give the song information a full row above controls; panel offsets track the
  actual bar height rather than covering long metadata.
- **Right panel** — “Now playing” queue and full **synced lyrics** view
- **Bottom tab bar** — native-app style navigation on phones: Home · Search ·
  Library · Add · Float, with safe-area (notch) support; the sidebar takes over on
  desktop

### PWA, speed & motion
- **Installable PWA** — web app manifest, generated icons, standalone display;
  a service worker caches the app shell for **instant startup** and offline
  use (live data — lyrics, metadata, playback — always hits the network)
- **Non-blocking playback setup** — the YouTube API loads asynchronously after
  the local UI boots, and the current song is pre-cued when the player becomes
  ready. A stalled or blocked API no longer holds up local navigation.
- **Smooth transitions** — a 220ms content-only crossfade between Home, Search
  and Library; navigation, now-playing controls and floating playback stay live.
  Uses scoped View Transitions where available and overlapping real panels via
  Web Animations otherwise. Rapid navigation cancels stale transitions; returning
  to a screen restores its scroll position without a delayed auto-scroll jump.
  Same-screen navigation does not animate, and reduced-motion preferences skip
  the route animation. The browser tab title is simply **SpotiBai**.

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
  highlighting, confirmed per-row removal, duplicate protection
- **Safe bulk removal** — in Your Library, choose **Select**, tick tracks
  in thumbnail/grid view, or use **Select shown** for the current library filter.
  Selections outside that filter remain selected; the total selected count is
  shown. **Remove selected** asks for confirmation; Cancel keeps your selection,
  and Done exits selection mode without removing anything. Clearing the whole
  queue also requires confirmation. The dialog snapshots its targets so later
  additions/reordering cannot accidentally remove other songs. A surviving
  playing song keeps its playback position; removing the current song chooses
  a remaining song while preserving paused/playing intent.
- **Share playlist** — opens the native Android/browser share sheet when the
  Web Share API supports it, invoked directly from a button tap (HTTPS required
  by supporting browsers). No pointer/touch detection excludes tablets or
  desktop-mode Android browsers. Cancellation does not silently copy anything;
  an unavailable/failed share falls back to copying the link, then a manual-copy
  prompt if clipboard access also fails. Shares contain the full valid playlist,
  independent of filtering/selection, including tracks previously marked failed.
  Links are limited to the first 500 unique video IDs, with truncation disclosed;
  recipients use the existing shared-playlist import flow. Queue metadata, lyrics
  settings and sync offsets are not included. Actual Android share-sheet UI still
  needs a physical-device check.
- **Transport** — shuffle “bag” (every song plays once before repeating),
  history-aware previous, repeat-one, ENDED fallback for throttled tabs
- **Lyrics** — LRCLIB synced/plain lyrics with artist, exact normalized title,
  version and duration checks. Wrong artists, covers/live/remix variants and cuts
  more than 15 seconds away are rejected. Prefetched lyrics are rechecked once
  video duration is known. Scroll / Focus / Karaoke share the playback clock
  and per-song tap-to-sync offset with PiP. Plain lyrics are labelled **PLAIN**,
  not falsely timestamped. Lyrics/source timing can still be missing or wrong;
  use the sync controls for video intros/outros. Perfect timing for every
  YouTube upload cannot be guaranteed.
- **Album art** — matching song/artist covers via iTunes/Deezer, with cached
  album names and recording durations when provided. Visible queue images warm
  covers through a two-request lookup limit, prioritizing the current song.
  Queue/playlist images retain video-thumbnail fallback. Desktop Document PiP
  mirrors the main player's current image, including that fallback; native
  canvas/video PiP uses CORS-safe matched album art or a neutral placeholder.
  Catalog/metadata matching cannot guarantee the original release for every
  unofficial upload, live performance, remix or cover.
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

## Saved lyric sync

**SYNC → tap the line you hear**, or the **− / +** timing controls, save the
adjustment immediately for that YouTube video. No separate Save button is
needed. The lyrics view confirms **Sync saved on this device**, and reopening
the same app/browser profile restores it automatically, including in PiP.
Adjustments for different videos are stored separately (the most recent 300).

These settings are local to the site's browser/app storage, not an account:
other devices, browser profiles or separately stored apps do not automatically
share them. Clearing site data, private-browsing cleanup, uninstalling the app,
or browser storage eviction can remove them. If saving is blocked or storage
is full, the UI warns that the adjustment may only last for this session.
Only the sync adjustment is saved; fetching lyrics and playing YouTube still
require the relevant online services.

## Background queue playback (best effort)

- The queue advances from the YouTube player's real **ENDED** event. A separate
  low-frequency playback monitor (about once per second while playback is
  requested/active) recovers a lost event without relying on visual animation
  frames, which stop when mobile apps/tabs are backgrounded. Completion requires
  the current video to have actually played and to report ENDED; elapsed wall
  time or simply reaching the duration never skips a song.
- The monitor also recovers a missed **PLAYING** notification after a short
  handoff settling period, so the completion guard does not get stuck waiting
  for an event that was never delivered. An autoplay-requested video observed
  as cued/unstarted receives one early start retry per load. Cue-only loads,
  stale video ids, explicit pauses and reported autoplay blocks do not trigger
  this retry. This only helps while the browser still lets the page execute.
- Visibility, page-show and lifecycle-resume events also reconcile missed
  completions when execution resumes. This can recover queue progression **on
  return**, not while an OS-frozen page cannot run JavaScript.
- If YouTube reports autoplay blocking, or hidden-page playback stalls after
  one retry, the selected song and queue are retained rather than skipping every
  song. A **Resume** message explains the limitation. Tap Resume in SpotiBai, or
  use the available system Play control; playback still needs browser permission.
  Explicit/OS pauses are not automatically overridden by lifecycle events.
- **Uninterrupted mobile/tablet background playback is not guaranteed.** A mobile
  browser/OS may freeze or discard the page, stop YouTube, or require a fresh
  gesture for the next song. Installing the PWA, a service worker, and the floating
  canvas do not grant native background-audio privileges. No timer, silent-audio
  trick or wake lock can legitimately promise to override those restrictions.
  Fully supported background music needs an appropriate supported media source
  and platform playback integration; this app uses YouTube embeds.

Automated tests cover the missed-event/background-monitor and blocked-playback
paths. Physical phone/tablet background or locked-screen playback must still be
checked on the user's exact browser and OS.

## Floating-window compatibility and limits

The launcher detects browser APIs, not screen width or user-agent strings.

| Browser capability | Floating player |
| --- | --- |
| Document Picture-in-Picture (typically supported desktop Chromium browsers) | Real always-on-top window with play/pause, next/previous, seek, artwork modes and clickable lyrics |
| Video Picture-in-Picture + `canvas.captureStream()` | Real native video PiP showing artwork, track details and current lyrics; use native/system media controls (custom HTML controls are not supported in video PiP) |
| WebKit native presentation mode + canvas capture | Attempts Safari's native PiP; support varies with iOS/iPadOS/Safari and device settings |
| Missing or blocked APIs | Explains the limitation; does not pretend the in-tab panel is an external overlay |

- Requires **HTTPS** (or localhost), a user tap, browser/OS permission, and a
  supported browser. An embedded preview may block PiP: open the site directly.
- The window can remain visible when switching tabs/apps; **the source tab must
  stay open**. Closing the tab/browser ends it. This is not a native background
  service and cannot force an OS overlay on every phone or tablet.
- Phone/tablet video PiP loads canvas-safe cover art with bounded retries. If a
  cover host blocks cross-origin image access, it tries the **wsrv.nl** image
  resizer for the same matched album image, never the video thumbnail. This
  sends the public image URL to that service; availability depends on those hosts
  and the network. If all candidates fail, a music-note placeholder remains.
  Loaded images redraw immediately without waiting for the background interval;
  late artwork from another song or a closed window is ignored. **Square** shows
  a larger album cover; **Hidden** deliberately hides it.
- Native video PiP on mobile/tablets renders a portrait or landscape canvas
  according to the saved launcher layout. Landscape places lyrics beside the
  cover/track information; portrait stacks them. Change layout in the source
  app's Float options (native video PiP cannot host clickable HTML settings).
  We request matching desktop window dimensions and redraw native capture on
  layout changes without creating a second stream/audio source. The browser/OS
  controls actual PiP size/aspect ratio and may require closing/reopening PiP
  to reflect a changed ratio; a site cannot force phone orientation or OS bounds.
- Some mobile browsers (including Safari versions without canvas-based PiP)
  cannot provide this view. Installing the PWA does not grant missing PiP APIs.
- YouTube remains the only audio source in the original tab. Browser/OS power
  management or YouTube background-playback restrictions can pause audio or
  throttle lyric updates when the app is backgrounded or the screen is locked.
- The PiP view is not automatically reopened on reload: browsers require a fresh
  user gesture. Closing PiP returns its hidden player template to the source document and releases any
  canvas capture tracks. No camera, microphone or screen-capture permission is
  requested.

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
js/search.js          YouTube discovery, public provider fallbacks, enqueue UI
js/lyrics.js          LRCLIB search, sync, karaoke/focus views, offsets
js/art.js             iTunes/Deezer official cover lookup + cache
js/visuals.js         Animated queue collage + shared mini-player UI
js/pip.js             Document/native video Picture-in-Picture + cleanup
js/app.js             State, transport, views rendering, wiring, SW registration
scripts/smoke.js      Headless smoke test (mocked YT API)
scripts/make-icons.js Regenerates icons/*.png in pure Node (no dependencies)
tests/                Core, playback engine and visual/mini-player tests
```

## 🌐 Deploy (GitHub Pages)

No build step — publish the repository root as a static site
(Settings → Pages → Deploy from a branch → `/ root`).

Live at **[demz07.github.io/SpotiBai](https://demz07.github.io/SpotiBai/)** —
open the HTTPS site directly (not an embedded preview) in a normal browser window.
Choose **Install app** in the top bar when the browser makes installation available.
Otherwise **Install options** explains the current connection, offline-worker and
browser-prompt status; it does not create a shortcut or claim installation succeeded.
The browser’s own menu may also offer **Install app / Install SpotiBai**.

### Brave / mobile installation

- The manifest requests a standalone app window, uses a stable project-scoped ID
  and includes regular and maskable icons. The service worker registers independently
  of YouTube/player startup, and the install event is captured early.
- Brave/OS policy determines whether installation is available and whether it
  produces a packaged app, launcher entry, or shortcut. The site cannot force an
  Android WebAPK, native APK, App Store binary or background YouTube playback.
- If Brave only offers **Add shortcut / Add to Home Screen**, this is **not** a
  guarantee of packaged app installation. Try an up-to-date supported browser's
  app-install flow (for example Chrome/Edge where available). Private/in-app browsers
  and embedded previews may not support installation.
- When launched in standalone/home-screen mode (including iOS), the install
  control is hidden rather than displaying an “App mode” badge. It also hides
  after the browser confirms installation; normal browser tabs still offer
  installation help when installation cannot be detected.
- On iPhone/iPad, installation uses the OS/browser’s home-screen web-app flow;
  this site cannot replace that with a native app installer.
- After deployment, reload the published site with a connection so the updated
  service worker and install UI can activate. Offline shell support does not cache
  YouTube streams or make streaming music work offline.

Automated tests exercise installation events, UI states, manifest/icons and worker
registration. Actual Brave/Android/iOS OS-level installation needs a device check.

## 📜 Notes

- Songs are played through the YouTube IFrame API (audio-first, hidden player).
- Lyrics come from [LRCLIB](https://lrclib.net) — free, no key required.
- Queue, view mode, lyrics offsets and options persist in `localStorage`
  (legacy `y2k-mp3:*` keys are migrated automatically).
- Built from the pocket-mp3-player logic by the same author — if you like the
  Y2K hardware widget itself, check it out:
  [Demz07/pocket-mp3-player](https://github.com/Demz07/pocket-mp3-player).


## Brave / slow-connection startup

- Local navigation, the queue and saved playlists boot without waiting for
  YouTube or Google Fonts. Font loading is optional/non-render-blocking, with
  system-font fallbacks. The player API is loaded asynchronously after local
  UI initialization.
- If the API or embedded player does not become ready within 12 seconds, a
  connection notice offers **Retry YouTube**. The library remains usable.
  Failed startup cancels pending autoplay intent so a late connection does not
  unexpectedly start audio. Browser autoplay permission is still required.
- If Brave Shields blocks the embedded YouTube player, check its site-specific
  controls and allow YouTube only if you trust it. The app neither disables
  Shields nor bypasses browser privacy/security settings. It cannot play
  YouTube when the required third-party service is blocked or unavailable.
- The service worker serves a version-matched HTML/JS/CSS shell, avoiding a new
  page paired with old cached scripts. An available worker update shows
  **Reload update**, which stops playback only when you choose to reload.
  Offline playback of YouTube audio is not supported. Cache/storage failures
  fall back to network where possible and artwork quota failures do not hide
  successfully downloaded images.
- Verification uses automated tests and Chromium fault simulations; physical
  Android Brave/Shields behavior still needs device testing.


## Liked Songs, desktop rows and fullscreen

- Use the circle **+** beside a song or in the now-playing bar to save a like;
  a green check means it is liked. Click again to unlike. This never starts,
  pauses or seeks music. Open **Liked Songs** from the desktop sidebar or the
  Library button, play the collection/a chosen song, or remove likes there.
- Likes are independent snapshots stored at `spotibai:likes` on this device,
  limited to 500 songs. Queue removal does not remove likes. Storage failures
  report an error without pretending to save. Clearing site data removes likes;
  there is no account or cloud sync.
- Desktop lists have compact cover/title/artist rows, album and recording-time
  columns (a dash when unknown), like controls and song options. The footer has
  circular cover art, compact central transport/progress and right-side tools.
  Mobile retains wrapping now-playing labels and compact rows.
- The footer **Fullscreen** button uses the browser Fullscreen API for the app.
  Click again or use Escape to exit. It never changes playback; unsupported or
  denied requests show a message. Browser/OS permissions still apply.


### Tracks labels and save feedback

The collection is labeled **Your Tracks** throughout navigation, search, import,
removal and playback messages. This is a wording change only: existing track
storage keys, order, playback scopes, sharing links and playlists are unchanged.
On mouse/trackpad devices, list-row like controls appear on row hover or keyboard
focus without moving the layout. Touch devices keep them visible; the now-playing
and Liked Songs controls stay visible too. A successful save shows **Song added
to Liked Songs** (and unlike shows a removal message). Failed writes only show
an error, never a success notification.

### Spotify playlist / song-list import

Open **Add songs → Import Spotify playlist or song list**. Playback is still
YouTube-only. Import reads titles/artists, searches the existing public YouTube
search services, then shows up to five candidates per song. Nothing is selected
or added automatically: choose a version (or leave **Skip**), optionally check it
on YouTube, and **Add selected to Your Tracks** or **Save selected to playlist**.
The latter opens the existing picker for an existing or new named playlist and
does not alter the playback collection. Adding matches does not interrupt the
active song. Duplicate matches are deduplicated and the 500-track limit applies.
Search can be stopped, edited and retried; completed results remain available.

**Without Spotify setup:** paste `Title — Artist` lines, paste a CSV/TSV with title
and artist headers, or choose a `.csv`, `.tsv` or `.txt` file. Common Spotify-export
headers `Track Name` and `Artist Name(s)` are supported, including quoted commas,
escaped quotes, multiline fields and a UTF-8 BOM. Import at most **100 unique songs
per batch**, with a **256 KB** input/file limit. Larger batches are rejected rather
than silently truncated. Local Spotify files, podcasts and missing tracks are
skipped. Matching sends song titles/artists to the same public search/proxy
providers as normal YouTube search; it may find a cover, live version or remix,
so review each result. Service availability is not guaranteed.

**Spotify links need authorized API access.** This static repository does not ship
a Spotify application Client ID or backend. In the optional connection setup:

1. Create a Web API app in <https://developer.spotify.com/dashboard> and configure
   authorized test users as required by Spotify. Development access may require a
   Premium account and is subject to Spotify's current user/access restrictions.
2. Register the **exact redirect URI shown in the app**. On GitHub Pages it is
   `https://demz07.github.io/SpotiBai/spotify-callback.html`. Preview/deployment
   domains need their own exact HTTPS redirect URI registered.
3. Enter only your **public Client ID** in the setup field, then connect. Never
   put a client secret in the browser, source code or chat. Sign-in opens a popup;
   leave the player tab open so playback continues. Allow popups if blocked.
4. Paste an `https://open.spotify.com/playlist/…` link and choose **Load playlist**.
   This reads metadata only; searching and adding remain explicit actions.

Spotify's new development-mode API limits track access to playlists the signed-in
user **owns or collaborates on**. A public, curated or personalized link is not a
guarantee of access. The app explains missing permissions, hidden track lists,
expired sessions and rate limits; use the text/CSV fallback if access is denied.
It does not scrape Spotify or route Spotify credentials through public proxies.

OAuth uses authorization code + **PKCE S256**, cryptographic state, exact-origin
and popup-source checks, a five-minute attempt timeout and a dedicated same-origin
callback with no external resources. The callback removes the authorization code
from its URL. Access tokens stay only in tab memory; no token, refresh token,
client secret, authorization code or verifier is stored in local/session storage.
Disconnect clears the tab session (it does not revoke Spotify's account-side grant;
manage that in Spotify account settings). Reloading requires reconnecting. Spotify
API/auth responses are never service-worker cached. Closing Add songs cancels
search/loading/sign-in work and ignores stale responses.

Verification includes mocked Spotify API/OAuth tests, parser/security/cancellation
regressions and real Chromium integration using simulated provider responses.
A live Spotify account/developer app is needed for an actual upstream sign-in;
that is not covered by the automated checks.

### Full-page saved playlists and floating-window naming

Saved playlist cards now open a dedicated **content page**, not the narrow
playlist detail modal. On desktop the sidebar, top search, now-playing/lyrics
panel and footer stay usable and undimmed. The page has a large cover banner,
playlist title, artists, saved-song count, play/pause and shuffle controls, and
compact thumbnail/title/artist rows with album/time where available. On phones,
the same page uses a smaller responsive banner and simplified columns; touch
save and song-option buttons stay accessible. Back to Library and desktop
back/forward navigation restore each page's scroll position. Navigation keeps
the existing content-only crossfade and reduced-motion behavior.

Opening a playlist does not start or replace playback. Starting a saved playlist
keeps its page open and traverses that saved snapshot; pause/shuffle/current-row
state stays in sync with the footer controls. Likes do not start playback.
Create/add/song-option/confirmation tasks remain small accessible dialogs; only
the old playlist-detail popup has been replaced. Playlist removal/deletion still
requires confirmation and does not delete songs from Your Tracks or other lists.
Existing local playlist storage, snapshots and share compatibility are unchanged.

The floating **document title is exactly SpotiBai**, matching its in-window
branding and the main tab. The native Document Picture-in-Picture toolbar's
`demz07.github.io` origin/security label belongs to the browser, not the app; web
code cannot rename, spoof or hide it. A custom domain can change the hostname
shown there but cannot turn that security field into arbitrary app-name text.

### Desktop floating artwork follows the main player

Document Picture-in-Picture now mirrors the **currently displayed main-player
artwork** (`np-art`) rather than performing an independent album-only lookup.
This intentionally supersedes the earlier desktop album-only rule: if the main
player displays a YouTube thumbnail fallback, the desktop floating window uses
that same image, not a different catalog cover or blank placeholder. Same-track
catalog upgrades, image-error fallbacks, hidden/missing images and track changes
propagate to the adopted floating document. A track-ID guard prevents a previous
track's image from appearing during a skip; reopening/restoring the floating
window reuses the current main source. Catalog updates cannot overwrite the
mirror independently. Native canvas/video PiP retains its CORS-safe artwork
loading and fallback policy; this change is for the desktop Document PiP view.

### Stream loading indication

The main footer play/pause button and desktop floating play/pause button share a
small **white circular loader** while an active play request is loading or YouTube
reports buffering. The button stays clickable: press it to cancel/pause the
pending stream. Playing, explicit pause, blocked autoplay, terminal errors and
player-load failure clear the loader; pre-cued/restored paused songs do not spin.
Only playback events drive this state, not guesses about connection speed, so a
brief network loss while buffered audio is still playing does not falsely show
loading. Engine state carries playback intent and a load-sequence guard to avoid
late paused/stale buffering reactivating the indicator.

The indicator preserves button dimensions, exposes `aria-busy` and a loading/pause
label, and becomes a static ring with reduced motion enabled. Native video/canvas
PiP also shows buffering text and a white arc within the rendered player; browser
or OS-owned play/pause controls cannot be restyled. Its muted visual stream keeps
updating during buffering without sending redundant play requests to YouTube.
