/* ============================================================
   SpotiBai — headless smoke test (jsdom)
   Boots the real index.html with a mocked YouTube IFrame API and
   exercises the main flows: routing, search, playback, transport,
   import, queue edits, right panel.
   Run: npm run smoke
   ============================================================ */
"use strict";

const path = require("path");
const fs = require("fs");
const { fileURLToPath } = require("url");
const { JSDOM, VirtualConsole, requestInterceptor } = require("jsdom");

const ROOT = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(name, cond, extra) {
  if (cond) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.error(`  FAIL ${name}${extra ? " — " + extra : ""}`);
  }
}

/* Serve local files under a fake origin; external calls (fonts, YouTube,
   CORS APIs) get an empty body so nothing hits the network. */
const ORIGIN = "https://spotibai.test";

function contentTypeFor(file) {
  if (file.endsWith(".js")) return "application/javascript; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  if (file.endsWith(".html")) return "text/html; charset=utf-8";
  return "application/octet-stream";
}

const localOnlyInterceptor = requestInterceptor((request) => {
  let file = null;
  if (request.url.startsWith(ORIGIN)) {
    const u = new URL(request.url);
    const rel = u.pathname === "/" ? "index.html" : u.pathname.replace(/^\//, "");
    file = path.join(ROOT, rel);
  } else if (request.url.startsWith("file://")) {
    file = fileURLToPath(request.url);
  }
  if (file) {
    try {
      const body = fs.readFileSync(file);
      return new Response(body, {
        headers: { "Content-Type": contentTypeFor(file) },
      });
    } catch (e) {
      return new Response("", { status: 404 });
    }
  }
  // External: pretend it loaded but is empty.
  const type =
    request.url.includes(".css") || request.url.includes("fonts.")
      ? "text/css"
      : "application/javascript";
  return new Response("", { headers: { "Content-Type": type } });
});

/* ---- mocked YouTube player -------------------------------- */
const PS = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };

function makeYT(window) {
  class MockPlayer {
    constructor(el, config) {
      this.config = config;
      this.videoId = null;
      this.state = PS.UNSTARTED;
      this.time = 0;
      this.duration = 216;
      MockPlayer.instances.push(this);
      setTimeout(() => config.events.onReady && config.events.onReady(this), 0);
    }
    _state(s) {
      this.state = s;
      this.config.events.onStateChange && this.config.events.onStateChange({ data: s });
    }
    playVideo() {
      this._state(PS.PLAYING);
    }
    pauseVideo() {
      this._state(PS.PAUSED);
    }
    cueVideoById(id) {
      this.videoId = typeof id === "object" ? id.videoId : id;
      this.state = PS.UNSTARTED;
      this._state(PS.CUED);
    }
    loadVideoById(id) {
      this.videoId = typeof id === "object" ? id.videoId : id;
      this.time = typeof id === "object" ? id.startSeconds || 0 : 0;
      this._state(PS.PLAYING);
    }
    stopVideo() {
      this._state(PS.UNSTARTED);
    }
    seekTo(s) {
      this.time = s;
    }
    getCurrentTime() {
      return this.time;
    }
    getDuration() {
      return this.duration;
    }
    getPlayerState() {
      return this.state;
    }
    getVideoData() {
      return { video_id: this.videoId, title: "Mock - Song", author: "Mock" };
    }
    setVolume() {}
    getPlaylist() {
      return [];
    }
    cuePlaylist() {}
    playVideoById() {}
  }
  MockPlayer.instances = [];
  return { YT: { Player: MockPlayer, PlayerState: PS } };
}

async function main() {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const virtualConsole = new VirtualConsole();
  const pageErrors = [];
  virtualConsole.on("jsdomError", (err) => {
    // CSS parse noise or our own script errors — collect, fail later.
    pageErrors.push(String(err && err.message));
  });

  const { YT } = makeYT();
  const dom = new JSDOM(html, {
    url: ORIGIN + "/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    resources: { interceptors: [localOnlyInterceptor] },
    virtualConsole,
    beforeParse(window) {
      window.matchMedia = () => ({
        matches: false,
        addListener() {},
        removeListener() {},
        addEventListener() {},
        removeEventListener() {},
      });
      window.YT = YT;
      // Offline: metadata lookups fail fast and count as "not checked".
      window.fetch = () => Promise.reject(new Error("offline"));
      window.addEventListener("error", (e) =>
        pageErrors.push(String(e.message || e.error)),
      );
    },
  });

  const { window } = dom;
  const doc = window.document;
  let pipWindow;
  const $ = (id) => doc.getElementById(id) || (pipWindow && !pipWindow.closed ? pipWindow.document.getElementById(id) : null);

  // Boot is tied to DOMContentLoaded (which also waits for styles/scripts).
  // A fixed delay can inspect the page before handlers/data are initialized.
  if (doc.readyState === "loading") {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Page boot timed out")), 10000);
      doc.addEventListener("DOMContentLoaded", () => {
        clearTimeout(timeout);
        resolve();
      }, { once: true });
    });
  }

  console.log("\n[boot]");
  check("App booted", !!window.App);
  check("SB modules present", !!(window.SB.engine && window.SB.importer && window.SB.lyrics && window.SB.art));
  check("home view active", $("view-home").classList.contains("active"));
  check("demo queue rendered (4 rows)", doc.querySelectorAll("#home-table .tr").length === 4);
  check("hero visible", !$("hero-card").hidden);
  check("counts show 4 songs", $("hero-sub").textContent === "4 songs");
  check("hero uses queue collage", doc.querySelectorAll("#hero-mosaic .hero-tile").length === 4);
  check("library hero uses queue collage", doc.querySelectorAll("#lib-hero-mosaic .hero-tile").length === 4);
  check("obsolete desktop toggle removed", !doc.querySelector('.ctl-btn.desktop-only') && !$("ctl-mini"));
  check("shared player hidden outside PiP", $("mini-player").hidden);
  // Adopt the actual player into a second document, exercising the real app
  // render/transport hooks while its DOM is outside the source tab.
  const pipDom = new JSDOM("<!doctype html><html><head></head><body></body></html>", {
    url: ORIGIN + "/", pretendToBeVisual: true,
  });
  pipWindow = pipDom.window;
  pipWindow.resizeTo = () => {};
  pipWindow.closed = false;
  const disposePip = pipWindow.close.bind(pipWindow);
  pipWindow.close = () => {
    if (pipWindow.closed) return;
    pipWindow.closed = true;
    pipWindow.dispatchEvent(new pipWindow.Event("pagehide"));
    disposePip();
  };
  window.documentPictureInPicture = { requestWindow: async () => pipWindow };
  await window.SB.pip.open();
  check("PiP player shown", !$("mini-player").hidden);
  check("mini-player shows current track", $("mini-title").textContent === "24K Magic");
  check("floating header includes logo and app brand", !!$("mini-player").querySelector(".mini-brand-logo") && $("mini-player").querySelector(".mini-brand-name").textContent === "SpotiBai");
  $("mini-layout").value = "landscape";
  $("mini-layout").dispatchEvent(new window.Event("change"));
  check("desktop floating layout switches to side lyrics", $("mini-player").dataset.layout === "landscape" && !!$("mini-player").querySelector(".mini-main + .mini-lyrics-pane"));
  check("layout setting syncs to launcher", $("pip-layout").value === "landscape");
  $("mini-layout").value = "portrait";
  $("mini-layout").dispatchEvent(new window.Event("change"));
  check("desktop floating layout returns to portrait", $("mini-player").dataset.layout === "portrait");

  pipWindow.document.querySelector('[data-mini-art="square"]').click();
  check("square artwork selected", $("mini-player").dataset.art === "square");
  pipWindow.document.querySelector('[data-mini-art="hidden"]').click();
  check("artwork can be hidden", $("mini-player").dataset.art === "hidden");
  pipWindow.document.querySelector('[data-mini-art="vinyl"]').click();
  /* ---- engine ready (manual: API script is stubbed) ---- */
  window.onYouTubeIframeAPIReady();
  await sleep(50);
  console.log("\n[engine]");
  check("engine ready fired", window.SB.engine.isReady());
  check(
    "first track pre-cued automatically at ready",
    window.SB.engine.currentId === "UqyT8IEBkvY",
    `got ${window.SB.engine.currentId}`,
  );
  check(
    "main player cued (not playing) at boot",
    YT.Player.instances[0].getPlayerState() === PS.CUED,
    `got state ${YT.Player.instances[0].getPlayerState()}`,
  );

  /* ---- likes: never touch the playback engine ---- */
  const beforeLike = window.SB.engine.seq;
  $("np-like").click();
  check("current song can be liked without playback changes", window.SB.likes.has(window.App.state.queue[window.App.state.currentIndex].id) && window.SB.engine.seq === beforeLike);
  $("library-liked").click();
  check("Liked Songs shows independent saved songs", $("liked-dialog").open && $("liked-body").querySelectorAll(".playlist-song").length === 1);
  $("liked-close").click();
  $("np-like").click();
  check("unlike updates saved state and current control", window.SB.likes.getAll().length === 0 && $("np-like").getAttribute("aria-pressed") === "false");

  /* ---- routing ---- */
  console.log("\n[routing]");
  doc.querySelector('.nav-item[data-view="search"]').click();
  check("search view active", $("view-search").classList.contains("active"));
  await sleep(80);
  check("global search focused", doc.activeElement === $("global-search"));

  const gs = $("global-search");
  gs.value = "funk";
  gs.dispatchEvent(new window.Event("input", { bubbles: true }));
  const hits = doc.querySelectorAll("#search-results .tr");
  check("search finds 1 match", hits.length === 1, `got ${hits.length}`);
  check("search highlights match", !!hits[0] && !!hits[0].querySelector("mark.pl-hit"));
  check("search keeps current song and full playback scope", window.SB.engine.currentId === "UqyT8IEBkvY" && window.App.getPlaybackIndices().length === 4);
  hits[0].click();
  check("explicit result choice activates matching playback", window.SB.engine.currentId === "OPf0YbXqDm0" && window.App.getPlaybackIndices().length === 1);
  check("search does not replace original queue", window.App.state.queue.length === 4);


  gs.value = "";
  gs.dispatchEvent(new window.Event("input", { bubbles: true }));
  check("tips back after clearing", !$("search-tips").hidden);
  check("clearing search restores full playback scope", window.App.getPlaybackIndices().length === 4);


  doc.querySelector('.nav-item[data-view="library"]').click();
  check("library view active", $("view-library").classList.contains("active"));
  check("library rows = 4", doc.querySelectorAll("#lib-content .tr").length === 4);
  check("plain list option removed", !doc.querySelector('.vs-btn[data-view="list"]') && doc.querySelectorAll('.vs-btn').length === 2);
  check("library filters and quick actions grouped", !!doc.querySelector('.lib-filter-row #lib-search') && !!doc.querySelector('.lib-action-row #btn-share'));
  doc.querySelector('.vs-btn[data-view="grid"]').click();
  check("grid view class", $("lib-content").classList.contains("view-grid"));
  doc.querySelector('.vs-btn[data-view="thumbs"]').click();

  doc.querySelector('.nav-item[data-view="home"]').click();
  check("back home", $("view-home").classList.contains("active"));
  $("nav-back").click();
  check("back button returns to library", $("view-library").classList.contains("active"));

  /* ---- bottom tab bar (mobile) + PWA head wiring ---- */
  console.log("\n[bottom nav + pwa]");
  const bnHome = doc.querySelector('.bn-item[data-view="home"]');
  bnHome.click();
  await sleep(30);
  check("bottom tab switches to home view", $("view-home").classList.contains("active"));
  check("bottom tab marks itself active", bnHome.classList.contains("active"));
  check(
    "sidebar tab stays in sync with bottom tab",
    doc.querySelector('.nav-item[data-view="home"]').classList.contains("active"),
  );
  check("web app manifest linked", !!doc.querySelector('link[rel="manifest"]'));
  check("independent install module loaded", !!window.SB.install);
  $("install-app").click();
  check("install help opens when browser provides no prompt", $("install-dialog").open);
  check("no fake installation offered", $("install-confirm").disabled);
  $("install-dismiss").click();
  check("install help closes", !$("install-dialog").open);
  const ytApi = [...doc.scripts].find((s) =>
    (s.getAttribute("src") || "").includes("iframe_api"),
  );
  check(
    "YouTube loading is isolated from app startup",
    !ytApi || ytApi.async === true,
  );
  $("bn-add").click();
  await sleep(20);
  check("bottom-bar Add opens import modal", $("add-modal").hidden === false);
  $("add-modal-close").click();
  await sleep(20);
  check("import modal closes again", $("add-modal").hidden === true);

  /* ---- playback ---- */
  console.log("\n[playback]");
  doc.querySelector('.nav-item[data-view="home"]').click();
  // Earlier filtering deliberately selected Uptown Funk without replacing the queue.
  // Choose the first track explicitly for the transport/lyrics fixture below.
  window.App.playTrack(0, { autoplay: false });
  $("ctl-play").click();
  await sleep(30);
  const mock = YT.Player.instances[0];
  check("first track loaded", mock.videoId === "UqyT8IEBkvY", `got ${mock.videoId}`);
  check("isPlaying true", window.App.state.isPlaying === true);
  check("body.is-playing", doc.body.classList.contains("is-playing"));
  check("np title", $("np-title").textContent === "24K Magic", `got "${$("np-title").textContent}"`);

  mock.time = 65;
  await sleep(60);
  check("progress reflects time", $("np-cur").textContent === "1:05", `got ${$("np-cur").textContent}`);
  check("duration shown", $("np-total").textContent === "3:36", `got ${$("np-total").textContent}`);
  check("mini-player tracks progress", $("mini-current").textContent === "01:05");
  $("mini-play").click();
  check("floating player pauses shared engine", !window.App.state.isPlaying && $("mini-play").getAttribute("aria-label") === "Play");
  $("mini-play").click();
  check("floating player resumes shared engine", window.App.state.isPlaying && $("mini-player").classList.contains("playing"));

  // Lyrics must work with the sidebar closed, using the same LRCLIB service.
  const offlineFetch = window.fetch;
  window.fetch = (url) => String(url).includes("lrclib.net")
    ? Promise.resolve({ ok: true, status: 200, json: async () => [{
        id: 1, trackName: "24K Magic", artistName: "Bruno Mars", duration: 216,
        syncedLyrics: "[00:00.00]First lyric\n[01:00.00]Second lyric\n[02:00.00]Last lyric",
      }] })
    : offlineFetch(url);
  await window.SB.lyrics.refreshForCurrent(true);
  await sleep(40);
  window.SB.visuals.updateProgress();
  check("compact lyrics load without sidebar", $("mini-lyrics-tag").textContent === "SYNCED");
  check("compact lyrics highlight current line", $("mini-lyrics").querySelector(".active")?.textContent === "Second lyric");
  $("mini-lyrics").querySelector("button").click();
  check("compact lyric click seeks shared engine", mock.time === 0);
  window.fetch = offlineFetch;
  // These are the real saved display controls from the main lyrics panel.
  const displayOption = (key, value) => doc.querySelector(`#lyr-opts-rows button[data-key="${key}"][data-val="${value}"]`).click();
  displayOption("view", "scroll");
  displayOption("size", "s");
  displayOption("align", "center");
  check("desktop PiP follows saved Scroll / S / Center settings", $("mini-lyrics").dataset.view === "scroll" && $("mini-lyrics").dataset.size === "s" && $("mini-lyrics").dataset.align === "center");
  displayOption("view", "focus");
  check("desktop PiP follows live Focus setting", $("mini-lyrics").dataset.view === "focus");
  mock.time = 75;
  displayOption("view", "karaoke");
  check("desktop PiP follows live Karaoke setting with progress", $("mini-lyrics").dataset.view === "karaoke" && !!$("mini-lyrics").querySelector(".active .k-done")?.textContent);
  displayOption("view", "scroll");
  $("mini-lyrics-toggle").click();
  check("desktop floating lyrics can be hidden", $("mini-lyrics-section").hidden && $("mini-lyrics-toggle").textContent === "Show lyrics");
  check("lyrics toggle does not pause playback", window.App.state.isPlaying);
  $("mini-lyrics-toggle").click();
  check("desktop floating lyrics can be shown", !$("mini-lyrics-section").hidden && $("mini-lyrics-toggle").getAttribute("aria-expanded") === "true");

  check("external Document PiP adopts player", !doc.getElementById("mini-player") && !!pipWindow.document.getElementById("mini-player"));
  pipWindow.document.getElementById("mini-next").click();
  check("external next controls real queue", mock.videoId === "OPf0YbXqDm0" && pipWindow.document.getElementById("mini-title").textContent === "Uptown Funk");
  pipWindow.document.getElementById("mini-prev").click();
  check("external previous controls real queue", mock.videoId === "UqyT8IEBkvY");
  pipWindow.close();
  check("closing external PiP restores player", !!$("mini-player") && !window.SB.pip.isOpen());


  $("ctl-next").click();
  await sleep(20);
  check("next track loaded", mock.videoId === "OPf0YbXqDm0", `got ${mock.videoId}`);
  $("ctl-prev").click();
  await sleep(20);
  check(
    "prev from start goes to previous track",
    mock.videoId === "UqyT8IEBkvY",
    `got ${mock.videoId}`,
  );

  /* ended -> auto advance */
  const beforeEnded = mock.videoId;
  mock.time = 0;
  mock.state = PS.ENDED;
  mock.config.events.onStateChange({ data: PS.ENDED });
  await sleep(20);
  check("ENDED advances track", mock.videoId !== beforeEnded, `got ${mock.videoId}`);

  // Lose the IFrame event, reset its ended clock, and hide the page. The engine
  // monitor (not the visual loop) must still progress the real app queue.
  const realNow = window.Date.now;
  const hiddenBefore = Object.getOwnPropertyDescriptor(doc, "hidden");
  Object.defineProperty(doc, "hidden", { value: true, configurable: true });
  window.Date.now = () => realNow() + 5000;
  const beforeMissedEnd = mock.videoId;
  mock.time = 0;
  mock.state = PS.ENDED;
  await sleep(1150);
  check("hidden-page missed ENDED advances queue without a near-end clock", mock.videoId !== beforeMissedEnd);
  window.Date.now = realNow;
  if (hiddenBefore) Object.defineProperty(doc, "hidden", hiddenBefore);
  else delete doc.hidden;
  const afterMissedEnd = mock.videoId;
  mock.config.events.onStateChange({ data: PS.ENDED }); // Late stale event, player is already PLAYING.
  check("late ENDED cannot skip the newly playing song", mock.videoId === afterMissedEnd);
  mock.state = PS.UNSTARTED;
  mock.config.events.onAutoplayBlocked();
  check("browser-blocked autoplay preserves the current song", mock.videoId === afterMissedEnd && !$("playback-notice").hidden && !window.App.state.isPlaying);
  $("playback-resume").click();
  check("Resume continues the preserved song", mock.videoId === afterMissedEnd && window.App.state.isPlaying && $("playback-notice").hidden);


  /* ---- toggles ---- */
  console.log("\n[transport toggles]");
  $("ctl-shuffle").click();
  check("shuffle on", $("ctl-shuffle").getAttribute("aria-pressed") === "true" && window.App.state.isShuffle);
  $("ctl-shuffle").click();
  check("shuffle off", window.App.state.isShuffle === false);
  $("ctl-repeat").click();
  check("repeat on", $("ctl-repeat").classList.contains("on") && window.App.state.isRepeat);
  $("ctl-repeat").click();

  /* ---- import ---- */
  console.log("\n[import]");
  $("btn-add-songs").click();
  check("modal opens", $("add-modal").hidden === false);
  $("bulk-input").value = "https://youtu.be/dQw4w9WgXcQ";
  $("btn-load-links").click();
  await sleep(400);
  check("queue grew to 5", window.App.state.queue.length === 5, `got ${window.App.state.queue.length}`);
  check("progress panel visible", $("import-progress").hidden === false);
  check(
    "progress reports the new song",
    /ADDED|CHECKING/i.test($("ip-label").textContent),
    `label="${$("ip-label").textContent}"`,
  );
  $("add-modal-close").click();
  check("modal closes", $("add-modal").hidden === true);

  /* ---- remove row ---- */
  console.log("\n[queue edits]");
  const rows = doc.querySelectorAll("#lib-content .tr");
  doc.querySelector('.nav-item[data-view="library"]').click();
  const lastRow = doc.querySelectorAll("#lib-content .tr");
  const target = lastRow[lastRow.length - 1];
  target.querySelector(".actions .icon-btn").click();
  check("song three-dot opens options without deleting", $("playlist-dialog").open && window.App.state.queue.length === 5);
  [...$("playlist-body").querySelectorAll("button")].find((b) => b.textContent === "Add to playlist").click();
  $("playlist-name").value = "Smoke favorites";
  $("playlist-name").form.dispatchEvent(new window.Event("submit", { cancelable: true }));
  check("create playlist with this song", window.SB.playlists.getAll()[0]?.tracks.length === 1);
  check("playlist save is persisted", !!window.localStorage.getItem("spotibai:playlists"));
  check("saving song preserves playback queue", window.App.state.queue.length === 5);
  doc.querySelectorAll("#lib-content .tr")[4].querySelector(".song-more").click();
  [...$("playlist-body").querySelectorAll("button")].find((b) => b.textContent === "Remove from tracks").click();
  check("remove asks for confirmation", $("remove-dialog").open && window.App.state.queue.length === 5);
  $("remove-confirm").click();
  await sleep(20);
  check("row removed", window.App.state.queue.length === 4, `got ${window.App.state.queue.length}`);

  let sharedPlaylist;
  const nativeShare = window.navigator.share;
  window.navigator.share = async (data) => { sharedPlaylist = data; };
  $("btn-share").click();
  check("share playlist calls native share from click", !!sharedPlaylist && window.PlayerCore.parseShareLink(sharedPlaylist.url).length === 4);
  await sleep(0);
  if (nativeShare) window.navigator.share = nativeShare;
  else delete window.navigator.share;
  $("btn-select").click();
  const playingId = window.SB.engine.currentId;
  const selected = [...doc.querySelectorAll("#lib-content .track-select")]
    .filter((input) => input.dataset.trackId !== playingId).slice(0, 2);
  selected.forEach((input) => input.click());
  check("bulk selection counts checked songs", $("lib-selection-count").textContent === "2 selected");
  const beforeBulkSave = window.SB.engine.seq;
  $("lib-add-selected").click();
  check("bulk selection opens playlist picker", $("playlist-dialog").open && /2 songs selected/.test($("playlist-description").textContent));
  $("playlist-name").value = "Bulk favorites";
  $("playlist-name").form.dispatchEvent(new window.Event("submit", { cancelable: true }));
  check("bulk create saves selected songs", window.SB.playlists.getAll().find(p => p.name === "Bulk favorites")?.tracks.length === 2);
  check("bulk save keeps playback and selection", window.SB.engine.seq === beforeBulkSave && window.App.state.isPlaying && $("lib-selection-count").textContent === "2 selected");
  $("lib-remove-selected").click();
  check("bulk removal confirms before modifying queue", $("remove-dialog").open && window.App.state.queue.length === 4);
  $("remove-confirm").click();
  check("bulk removal keeps the playing song", window.App.state.queue.length === 2 && window.SB.engine.currentId === playingId && window.App.state.isPlaying);


  /* ---- right panel ---- */
  console.log("\n[right panel]");
  $("ctl-lyrics").click();
  check("panel open", doc.body.classList.contains("panel-open"));
  check("lyrics tab visible", !$("rp-lyrics-body").hidden && $("rp-queue-body").hidden);
  check("lyrics shows a status message", !!$("lyr-lines").querySelector(".lyr-msg"));
  $("rp-tab-queue").click();
  check("queue tab back", !$("rp-queue-body").hidden && $("rp-lyrics-body").hidden);
  check("rp now row", !!$("rp-now").querySelector(".rp-row"));
  $("rp-close").click();
  check("panel closed", !doc.body.classList.contains("panel-open"));

  /* ---- clear ---- */
  console.log("\n[clear]");
  doc.querySelector('.nav-item[data-view="library"]').click();
  $("btn-clear").click();
  check("clear asks for confirmation", $("remove-dialog").open && window.App.state.queue.length === 2);
  $("remove-confirm").click();
  await sleep(20);
  check("queue empty", window.App.state.queue.length === 0);
  check("saved playlist survives queue removal and clear", window.SB.playlists.getAll()[0]?.tracks.length === 1);
  check("library collage clears with queue", $("lib-hero-mosaic").children.length === 0);
  check("collage clears with queue", $("hero-mosaic").children.length === 0);
  check("floating player clears with queue", $("mini-play").disabled && $("mini-title").textContent === "Nothing playing");
  doc.querySelector('.nav-item[data-view="home"]').click();
  check("empty hero shown", $("empty-hero").hidden === false && $("hero-card").hidden === true);

  /* ---- share link receive ---- */
  console.log("\n[share link]");
  window.location.hash = "#share=1.dQw4w9WgXcQ";
  window.dispatchEvent(new window.Event("hashchange"));
  await sleep(400);
  const sharedQueue = window.App.state.queue;
  check(
    "shared song added to empty queue",
    sharedQueue.length === 1 && sharedQueue[0].id === "dQw4w9WgXcQ",
    `got ${JSON.stringify(sharedQueue.map((t) => t.id))}`,
  );
  check("hash stripped from address", !/share=/.test(window.location.hash));

  /* ---- YouTube discovery -> enqueue (must not interrupt the current song) ---- */
  console.log("\n[youtube search]");
  const fetchBeforeSearch = window.fetch;
  window.fetch = async (url) => {
    if (String(url).includes("allorigins.win")) return { ok: true, text: async () => `<script>var ytInitialData = ${JSON.stringify({ contents: [{ videoRenderer: { videoId: "kJQP7kiw5Fk", title: { runs: [{ text: "Artist - Found Song" }] }, ownerText: { runs: [{ text: "Artist" }] }, lengthText: { simpleText: "3:00" } } }] })};</script>` };
    if (String(url).includes("noembed.com")) return { ok: true, json: async () => ({ title: "Artist - Found Song", author_name: "Artist" }) };
    return fetchBeforeSearch(url);
  };
  window.App.openAddModal();
  $("yt-search-input").value = "Artist Found Song";
  await window.SB.search.search();
  check("YouTube results rendered", $("yt-search-results").children.length === 1);
  const beforeSearchSong = window.SB.engine.currentId;
  const beforeSearchSeq = window.SB.engine.seq;
  await $("yt-search-results").querySelector("button").onclick();
  check("search result queued", window.App.state.queue.some((track) => track.id === "kJQP7kiw5Fk"));
  check("search Add does not interrupt playback", window.SB.engine.currentId === beforeSearchSong && window.SB.engine.seq === beforeSearchSeq);
  check("search duplicate guarded", $("yt-search-results").querySelector("button").disabled);
  window.App.closeAddModal();
  window.fetch = fetchBeforeSearch;

  /* ---- volume ---- */
  console.log("\n[volume]");
  window.App.state && $("ctl-vol").click(); // mute
  check("muted", window.App.state.volume === 0);
  $("ctl-vol").click();
  check("restored", window.App.state.volume > 0);

  /* ---- errors? ---- */
  const realErrors = pageErrors.filter(
    (m) => !/Could not load|not implemented|css/i.test(m),
  );
  console.log("\n[page errors]");
  check("no uncaught page errors", realErrors.length === 0, realErrors.join(" | "));

  console.log(
    `\n${failures === 0 ? "SMOKE TEST PASSED" : `SMOKE TEST FAILED (${failures})`}\n`,
  );
  window.close();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("smoke crashed:", err);
  process.exit(1);
});
