const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const core = require("../js/player-core.js");
const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
const source = fs.readFileSync(path.join(__dirname, "../js/app.js"), "utf8");
const tracks = [
  { id: "UqyT8IEBkvY", title: "First Match", artist: "Group" },
  { id: "OPf0YbXqDm0", title: "Not in filter", artist: "Other" },
  { id: "fJ9rUzIMcZQ", title: "Second Match", artist: "Group" },
  { id: "y6120QOlsfU", title: "Last Song", artist: "Other" },
];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function setup(t, savedView) {
  const dom = new JSDOM(html, {
    url: "https://spotibai.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  w.matchMedia = () => ({ matches: true });
  w.requestAnimationFrame = () => 1;
  w.cancelAnimationFrame = () => {};
  const handlers = {};
  const loads = [];
  const media = {};
  w.navigator.mediaSession = {
    setActionHandler(action, fn) {
      media[action] = fn;
    },
  };
  w.MediaMetadata = class {
    constructor(data) {
      Object.assign(this, data);
    }
  };
  const engine = {
    currentId: null,
    seq: 0,
    time: 0,
    on(event, fn) {
      handlers[event] = fn;
    },
    isReady: () => true,
    load(id, { autoplay } = {}) {
      this.currentId = id;
      this.seq++;
      this.time = 0;
      loads.push(id);
      handlers.state?.({ state: autoplay ? "playing" : "paused" });
    },
    play() {
      if (this.currentId) handlers.state({ state: "playing" });
    },
    pause() {
      handlers.state({ state: "paused" });
    },
    toggle() {
      if (w.App.state.isPlaying) this.pause();
      else this.play();
    },
    stop() {
      this.currentId = null;
      this.seq++;
      this.time = 0;
    },
    seekSeconds(sec) {
      this.time = sec;
    },
    getTime() {
      return this.time;
    },
    getDuration: () => 180,
    setVolume() {},
    endedFallbackDue: () => false,
    videoData: () => null,
  };
  const noop = () => {};
  w.PlayerCore = core;
  w.SB = {
    engine,
    importer: { init: noop, fetchTrackMeta: async () => "unknown" },
    search: { init: noop, refreshQueueState: noop, cancel: noop },
    lyrics: {
      init: noop,
      onTrackChange: noop,
      onMetaChange: noop,
      onShown: noop,
      onHidden: noop,
      updateHighlight: noop,
      onPlaying: noop,
    },
    visuals: {
      init: noop,
      renderCollage: noop,
      renderPlayer: noop,
      updateProgress: noop,
    },
    pip: { init: noop },
    art: {
      makeImg() {
        return w.document.createElement("img");
      },
      applyImages: noop,
      officialArtFor: () => null,
      youtubeThumb: (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      refreshTrack: noop,
    },
  };
  if (savedView !== undefined) w.localStorage.setItem("spotibai:view", savedView);
  vm.runInContext(source, dom.getInternalVMContext());
  await sleep(0); // real DOMContentLoaded boots the app once
  const App = w.App;
  App.state.queue = tracks.map((track) => ({ ...track }));
  App.state.currentIndex = 0;
  App.renderAll();
  handlers.ready();
  const el = (id) => w.document.getElementById(id);
  function query(text) {
    el("global-search").value = text;
    el("global-search").dispatchEvent(new w.Event("input", { bubbles: true }));
  }
  function leave(view = "home") {
    w.document.querySelector(`.nav-item[data-view="${view}"]`).click();
  }
  function current() {
    return App.state.currentIndex;
  }
  function ended() {
    handlers.ended();
  }
  return {
    context: dom.getInternalVMContext(),
    w,
    App,
    engine,
    loads,
    handlers,
    media,
    el,
    query,
    leave,
    current,
    ended,
  };
}


const removeButton = (w, index = 0, area = "lib-content") =>
  w.document.querySelectorAll(`#${area} .actions .icon-btn`)[index];
const checkSong = (w, index = 0) => w.document.querySelectorAll("#lib-content .track-select")[index];
function filterLibrary(w, value) {
  const input = w.document.getElementById("lib-search");
  input.value = value;
  input.dispatchEvent(new w.Event("input", { bubbles: true }));
}

test("X requires a modal confirmation; Cancel/Escape leave the queue and playback untouched", async (t) => {
  const { w, App, el, engine, loads } = await setup(t);
  App.playTrack(0);
  engine.time = 42;
  const queue = App.state.queue;
  const before = loads.length;
  const button = removeButton(w, 1);
  button.focus();
  button.click();
  assert.equal(el("remove-dialog").open, true);
  assert.equal(w.document.activeElement, el("remove-cancel"));
  assert.equal(queue.length, 4);
  assert.match(el("remove-dialog-description").textContent, /Not In Filter/i);
  el("remove-cancel").click();
  assert.equal(el("remove-dialog").open, false);
  assert.equal(w.document.activeElement, button);
  button.click();
  el("remove-dialog").dispatchEvent(new w.Event("cancel", { cancelable: true }));
  assert.equal(el("remove-dialog").open, false);
  assert.equal(App.state.queue, queue);
  assert.equal(queue.length, 4);
  assert.equal(engine.time, 42);
  assert.equal(loads.length, before);
});

test("Home, Search and right-panel X controls also require confirmation", async (t) => {
  const { w, el, App, query } = await setup(t);
  removeButton(w, 1, "home-table").click();
  assert.equal(el("remove-dialog").open, true);
  el("remove-cancel").click();
  query("match");
  removeButton(w, 0, "search-results").click();
  assert.equal(el("remove-dialog").open, true);
  el("remove-cancel").click();
  w.document.querySelector("#rp-list .icon-btn").click();
  assert.equal(el("remove-dialog").open, true);
  el("remove-cancel").click();
  assert.equal(App.state.queue.length, 4);
});

test("confirmation uses stable song identity when the queue changes while the modal is open", async (t) => {
  const { w, App, el } = await setup(t);
  const target = App.state.queue[1];
  removeButton(w, 1).click();
  App.state.queue.unshift({ id: "dQw4w9WgXcQ", title: "Added later", artist: "Artist" });
  el("remove-confirm").click();
  assert.equal(App.state.queue.includes(target), false);
  assert.equal(App.state.queue[0].title, "Added later");
  assert.equal(App.state.queue.length, 4);
  el("remove-confirm").click(); // Duplicate confirmation cannot remove another song.
  assert.equal(App.state.queue.length, 4);
});

test("a removed/re-added song with the same ID is not deleted by a stale confirmation", async (t) => {
  const { w, App, el } = await setup(t);
  const original = App.state.queue[1];
  removeButton(w, 1).click();
  const replacement = { ...original };
  App.state.queue[1] = replacement;
  el("remove-confirm").click();
  assert.equal(App.state.queue.includes(replacement), true);
  assert.equal(App.state.queue.length, 4);
});

test("bulk selection works across thumbnail/grid views without starting playback or losing selection", async (t) => {
  const { w, el, loads } = await setup(t);
  const before = loads.length;
  el("btn-select").click();
  checkSong(w, 0).click();
  checkSong(w, 2).click();
  assert.equal(el("lib-selection-count").textContent, "2 selected");
  assert.equal(el("lib-select-all").indeterminate, true);
  for (const view of ["thumbs", "grid", "thumbs"]) {
    w.document.querySelector(`.vs-btn[data-view="${view}"]`).click();
    assert.equal(checkSong(w, 0).checked, true);
    assert.equal(checkSong(w, 1).checked, false);
    assert.equal(checkSong(w, 2).checked, true);
  }
  assert.equal(w.document.querySelectorAll("#home-table .track-select").length, 0);
  assert.equal(loads.length, before);
  el("lib-selection-cancel").click();
  assert.equal(el("lib-selection").hidden, true);
  assert.equal(w.document.querySelectorAll(".track-select").length, 0);
});

test("Select shown follows the library filter; selections persist outside the filter and can be cancelled", async (t) => {
  const { w, App, el } = await setup(t);
  el("btn-select").click();
  checkSong(w, 1).click();
  filterLibrary(w, "match");
  el("lib-select-all").click();
  assert.equal(el("lib-selection-count").textContent, "3 selected");
  assert.equal(el("lib-select-all").checked, true);
  el("lib-remove-selected").click();
  assert.match(el("remove-dialog-title").textContent, /3 songs/);
  assert.equal(App.state.queue.length, 4);
  el("remove-cancel").click();
  assert.equal(el("lib-selection-count").textContent, "3 selected");
  el("lib-select-all").click();
  assert.equal(el("lib-selection-count").textContent, "1 selected", "unselect shown leaves hidden selections alone");
  filterLibrary(w, "no such track");
  assert.equal(el("lib-select-all").disabled, true);
  filterLibrary(w, "");
  assert.equal(checkSong(w, 1).checked, true);
});

test("bulk remove is atomic and preserves a surviving current song's time/playing state", async (t) => {
  const { w, App, engine, el, loads } = await setup(t);
  App.playTrack(2);
  engine.time = 57;
  const current = App.state.queue[2];
  const queue = App.state.queue;
  const before = loads.length;
  el("btn-select").click();
  checkSong(w, 0).click();
  checkSong(w, 3).click();
  el("lib-remove-selected").click();
  el("remove-confirm").click();
  assert.equal(App.state.queue, queue);
  assert.equal(queue.length, 2);
  assert.equal(queue[App.state.currentIndex], current);
  assert.equal(engine.time, 57);
  assert.equal(App.state.isPlaying, true);
  assert.equal(loads.length, before);
  assert.equal(el("lib-selection").hidden, true);
});

test("removing a paused current song chooses the next survivor without autoplay; select-all can empty the queue", async (t) => {
  const { w, App, engine, el } = await setup(t);
  App.playTrack(1, { autoplay: false });
  el("btn-select").click();
  checkSong(w, 0).click();
  checkSong(w, 1).click();
  el("lib-remove-selected").click();
  el("remove-confirm").click();
  assert.equal(engine.currentId, tracks[2].id);
  assert.equal(App.state.isPlaying, false);
  el("btn-select").click();
  el("lib-select-all").click();
  el("lib-remove-selected").click();
  el("remove-confirm").click();
  assert.equal(App.state.queue.length, 0);
  assert.equal(engine.currentId, null);
  assert.equal(el("btn-share").disabled, true);
});

test("clear queue confirms a snapshot and does not remove songs added while confirming", async (t) => {
  const { App, el } = await setup(t);
  el("btn-clear").click();
  assert.equal(App.state.queue.length, 4);
  App.state.queue.push({ id: "dQw4w9WgXcQ", title: "New song", artist: "Artist" });
  el("remove-confirm").click();
  assert.equal(App.state.queue.length, 1);
  assert.equal(App.state.queue[0].title, "New song");
});

test("confirmation renders untrusted song names as text and ignores transport shortcuts", async (t) => {
  const { w, App, el, loads } = await setup(t);
  App.state.queue[1].title = '<img src=x onerror="alert(1)">';
  App.renderAll();
  const before = loads.length;
  removeButton(w, 1).click();
  assert.equal(el("remove-dialog").querySelectorAll("img").length, 0);
  assert.match(el("remove-dialog-list").textContent, /<img/);
  w.document.dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }));
  assert.equal(loads.length, before);
});

test("native playlist sharing opens regardless of pointer type and shares the whole valid queue", async (t) => {
  const { w, App, el } = await setup(t);
  w.matchMedia = () => ({ matches: false }); // Android desktop mode / tablet with mouse.
  App.state.queue[1].failed = true;
  let shared;
  let checked;
  w.navigator.canShare = (data) => { checked = data; return true; };
  w.navigator.share = async (data) => { shared = data; };
  filterLibrary(w, "match");
  el("btn-share").click();
  assert.ok(shared, "native API is invoked in the click stack, before clipboard/await work");
  await sleep(0);
  assert.equal(shared, checked);
  assert.deepEqual(core.parseShareLink(shared.url), tracks.map((track) => track.id));
  assert.equal(shared.title, "SpotiBai playlist");
  assert.match(shared.text, /4 songs/);
  assert.equal(el("btn-share").disabled, false);
});

test("only one share sheet opens at a time and cancellation does not copy behind the user's back", async (t) => {
  const { w, el } = await setup(t);
  let reject;
  let calls = 0;
  let copies = 0;
  w.navigator.share = () => { calls++; return new Promise((resolve, fail) => { reject = fail; }); };
  w.navigator.clipboard = { writeText: async () => { copies++; } };
  el("btn-share").click();
  el("btn-share").click();
  assert.equal(calls, 1);
  assert.equal(el("btn-share").disabled, true);
  reject(Object.assign(new Error("cancelled"), { name: "AbortError" }));
  await sleep(0);
  assert.equal(copies, 0);
  assert.equal(el("btn-share").disabled, false);
});

test("unavailable, unsupported and rejected native share use the clipboard fallback", async (t) => {
  for (const kind of ["missing", "unsupported", "denied"]) {
    const { w, el } = await setup(t);
    let copied;
    let nativeCalls = 0;
    if (kind !== "missing") w.navigator.share = async () => { nativeCalls++; throw new Error("not allowed"); };
    if (kind === "unsupported") w.navigator.canShare = () => false;
    w.navigator.clipboard = { writeText: async (url) => { copied = url; } };
    el("btn-share").click();
    await sleep(0);
    assert.deepEqual(core.parseShareLink(copied), tracks.map((track) => track.id));
    assert.equal(nativeCalls, kind === "denied" ? 1 : 0);
    assert.match(el("toast").textContent, /LINK COPIED/);
  }
});

test("sharing discloses the existing link limit instead of claiming to share more songs", async (t) => {
  const { w, App, el } = await setup(t);
  App.state.queue = Array.from({ length: core.MAX_SHARED_TRACKS + 1 }, (_, i) => ({ id: String(i).padStart(11, "0"), title: `Song ${i}`, artist: "Artist" }));
  let shared;
  w.navigator.share = async (data) => { shared = data; };
  el("btn-share").click();
  await sleep(0);
  assert.equal(core.parseShareLink(shared.url).length, core.MAX_SHARED_TRACKS);
  assert.match(shared.text, /500 of 501/);
  assert.match(el("toast").textContent, /FIRST 500 OF 501/);
});

test("manual-copy fallback provides the playlist URL and cleans up clipboard helper elements", async (t) => {
  const { w, el } = await setup(t);
  let prompted;
  w.navigator.clipboard = { writeText: async () => { throw new Error("blocked"); } };
  w.document.execCommand = () => { throw new Error("unsupported"); };
  w.prompt = (text, url) => { prompted = url; };
  const before = w.document.querySelectorAll("textarea").length;
  el("btn-share").click();
  await sleep(0);
  assert.deepEqual(core.parseShareLink(prompted), tracks.map((track) => track.id));
  assert.equal(w.document.querySelectorAll("textarea").length, before);
  assert.equal(el("btn-share").disabled, false);
});

test("keyboard row activation fires once, and keyboard checkbox/removal actions never start playback", async (t) => {
  const { w, App, el } = await setup(t);
  const row = w.document.querySelector("#lib-content .tr");
  row.focus();
  row.dispatchEvent(new w.KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
  assert.equal(App.state.isPlaying, true, "row Space must not bubble into a second global play toggle");
  App.togglePlay();
  const x = removeButton(w, 1);
  x.focus();
  x.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.equal(App.state.isPlaying, false);
  el("btn-select").click();
  const check = checkSong(w, 1);
  check.focus();
  check.dispatchEvent(new w.KeyboardEvent("keydown", { key: " ", bubbles: true }));
  assert.equal(App.state.isPlaying, false);
});

test("selection is ID-based across reordering and pruned when selected songs disappear", async (t) => {
  const { w, App, el } = await setup(t);
  el("btn-select").click();
  checkSong(w, 1).click();
  const selectedId = App.state.queue[1].id;
  App.state.queue.reverse();
  App.renderAll();
  assert.equal(w.document.querySelector(`#lib-content input[data-track-id="${selectedId}"]`).checked, true);
  App.removeIndex(App.state.queue.findIndex((track) => track.id === selectedId));
  assert.equal(el("lib-selection-count").textContent, "0 selected");
  assert.equal(el("lib-remove-selected").disabled, true);
});


test("library removes the plain list view and migrates its saved preference to thumbnails", async (t) => {
  for (const saved of [undefined, "list", "unknown"]) {
    const { w, App, el } = await setup(t, saved);
    assert.equal(w.document.querySelector('.vs-btn[data-view="list"]'), null);
    assert.equal(w.document.querySelectorAll('.vs-btn').length, 2);
    assert.equal(App.state.queueView, "thumbs");
    assert.equal(w.localStorage.getItem("spotibai:view"), "thumbs");
    assert.ok(el("lib-content").classList.contains("view-thumbs"));
    assert.equal(w.document.querySelector('.vs-btn[data-view="thumbs"]').getAttribute("aria-pressed"), "true");
  }
});

test("grid choice restores and thumbnail/grid switching persists without changing playback", async (t) => {
  const { w, App, el, loads } = await setup(t, "grid");
  assert.equal(App.state.queueView, "grid");
  const before = loads.length;
  for (const view of ["thumbs", "grid"]) {
    w.document.querySelector(`.vs-btn[data-view="${view}"]`).click();
    assert.equal(w.localStorage.getItem("spotibai:view"), view);
    assert.ok(el("lib-content").classList.contains(`view-${view}`));
    assert.equal(w.document.querySelectorAll('.vs-btn[aria-pressed="true"]').length, 1);
  }
  assert.equal(loads.length, before);
  assert.equal(App.state.queue.length, 4);
});


test("rapid navigation handles skipped view transitions without leaving animation state behind", async (t) => {
  const { w, App, el } = await setup(t);
  w.matchMedia = () => ({ matches: false });
  w.document.startViewTransition = (apply) => {
    apply();
    return {
      ready: Promise.reject(new Error("Transition was skipped")),
      finished: Promise.reject(new Error("Transition interrupted")),
    };
  };
  for (const view of ["search", "library", "home", "library"]) {
    w.document.querySelector(`.nav-item[data-view="${view}"]`).click();
  }
  await sleep(0);
  assert.equal(App.state.view, "library");
  assert.ok(el("view-library").classList.contains("active"));
  assert.equal(w.document.querySelectorAll(".route-leaving").length, 0);
});


test("compact playlist icon actions retain explicit accessible names and selection state", async (t) => {
  const { w, el, loads } = await setup(t);
  const names = { "btn-select": "Select songs", "btn-share": "Share playlist", "btn-clear": "Clear tracks", "lib-add": "Add songs" };
  for (const [id, label] of Object.entries(names)) {
    assert.equal(el(id).getAttribute("aria-label"), label);
    assert.ok(el(id).getAttribute("title"));
    assert.ok(el(id).closest(".lib-action-row"));
    assert.ok(el(id).querySelector('svg[aria-hidden="true"]'));
  }
  const before = loads.length;
  el("btn-select").click();
  assert.equal(el("btn-select").getAttribute("aria-pressed"), "true");
  el("lib-selection-cancel").click();
  assert.equal(el("btn-select").getAttribute("aria-pressed"), "false");
  assert.equal(loads.length, before);
});

test("real song menu opens a playlist chooser or the existing queue removal confirmation", async (t) => {
  const { w, App, el, loads, context } = await setup(t);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/playlists.js"), "utf8"), context);
  w.SB.playlists.init(App);
  const before = loads.length;
  removeButton(w, 1).click();
  assert.equal(el("playlist-dialog").open, true);
  assert.equal(el("remove-dialog").open, false);
  [...el("playlist-body").querySelectorAll("button")].find(b => b.textContent === "Add to playlist").click();
  assert.equal(el("playlist-dialog-title").textContent, "Add to playlist");
  assert.equal(loads.length, before);
  el("playlist-dialog-close").click();
  removeButton(w, 1).click();
  [...el("playlist-body").querySelectorAll("button")].find(b => b.textContent === "Remove from tracks").click();
  assert.equal(el("remove-dialog").open, true);
  assert.equal(App.state.queue.length, 4);
  el("remove-cancel").click();
});

test("playing a saved playlist preserves the main queue and traverses its own order", async (t) => {
  const { App, el, engine } = await setup(t);
  const original = App.state.queue.slice();
  App.playSavedPlaylist([original[2], original[0]], 0, "My mix");
  assert.equal(App.state.queue.length, 4);
  assert.equal(engine.currentId, original[2].id);
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [2, 0]);
  App.nextTrack();
  assert.equal(engine.currentId, original[0].id);
  assert.equal(el("playlist-playback").hidden, false);
  const current = App.state.currentIndex;
  el("playlist-playback-end").click();
  assert.equal(App.getPlaybackIndices().length, 4);
  assert.equal(App.state.currentIndex, current);
});

test("playlist playback adds missing songs once, preserves main history, and clears scope when its queue is cleared", async (t) => {
  const { App, el, w, engine } = await setup(t);
  const track = { id: "dQw4w9WgXcQ", title: "Saved only", artist: "Singer" };
  App.state.shuffleBag = [App.state.queue[1].id];
  App.state.playHistory = [App.state.queue[2].id];
  const history = Array.from(App.state.playHistory);
  App.playSavedPlaylist([track, App.state.queue[0]], 0, "Saved");
  assert.equal(App.state.queue.length, 5);
  assert.equal(engine.currentId, track.id);
  App.nextTrack();
  assert.deepEqual(Array.from(App.state.playHistory), history);
  App.playSavedPlaylist([track], 0, "Saved");
  assert.equal(App.state.queue.length, 5);
  el("btn-clear").click(); el("remove-confirm").click();
  assert.equal(App.state.queue.length, 0);
  assert.equal(el("playlist-playback").hidden, true);
  App.state.queue.push(track); App.renderAll();
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [0]);
});

test("full queue rejects missing playlist songs atomically; browsing Search preserves playlist scope", async (t) => {
  const { App, el, w } = await setup(t);
  const original = App.state.queue.slice();
  App.playSavedPlaylist([original[2], original[0]], 0, "Subset");
  const seq = w.SB.engine.seq;
  w.document.querySelector('.nav-item[data-view="search"]').click();
  assert.equal(el("playlist-playback").hidden, false);
  assert.equal(App.getPlaybackIndices().length, 2);
  el("global-search").value = "Match";
  el("global-search").dispatchEvent(new w.Event("input", { bubbles: true }));
  assert.equal(w.SB.engine.seq, seq);
  assert.equal(App.getPlaybackIndices().length, 2);
  el("search-results").querySelector('.tr[data-idx="0"]').click();
  assert.equal(el("playlist-playback").hidden, true);
  assert.equal(App.getPlaybackIndices().length, 2);
  App.state.queue = Array.from({ length: 500 }, (_, i) => ({ id: `a${String(i).padStart(10, "0")}`, title: "Song", artist: "Artist" }));
  App.state.currentIndex = 0;
  App.renderAll();
  App.playSavedPlaylist([original[0]], 0, "Needs room");
  assert.equal(App.state.queue.length, 500);
  assert.equal(App.state.queue.some((t) => t.id === original[0].id), false);
  assert.equal(el("playlist-playback").hidden, true);
});


test("selecting a track before YouTube is ready preserves play intent, but a failed connection cancels it", async t => {
  const { w, App, engine, handlers } = await setup(t);
  let ready = false;
  engine.isReady = () => ready;
  const requests = [];
  const load = engine.load.bind(engine);
  engine.load = (id, options) => { requests.push({ id, autoplay: options.autoplay }); if (ready) load(id, options); };
  App.playTrack(1);
  ready = true; handlers.ready();
  assert.equal(requests.at(-1).id, tracks[1].id);
  assert.equal(requests.at(-1).autoplay, true);
  ready = false;
  App.playTrack(2);
  w.dispatchEvent(new w.Event("spotibai:player-unavailable"));
  ready = true; handlers.ready();
  assert.equal(requests.at(-1).id, tracks[2].id);
  assert.equal(requests.at(-1).autoplay, false, "a late API must not start audio after reporting failure");
});


test("system Pause cancels play requested before YouTube becomes ready", async t => {
  const { App, engine, handlers, media } = await setup(t);
  let ready = false;
  engine.isReady = () => ready;
  const requests = [];
  engine.load = (id, options) => requests.push(options.autoplay);
  App.playTrack(1);
  media.pause();
  ready = true; handlers.ready();
  assert.equal(requests.at(-1), false);
});

test("bulk Add to playlist uses all selected songs across filters without touching playback or queue", async t => {
  const { w, App, el, engine, loads, context } = await setup(t);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/playlists.js"), "utf8"), context);
  w.SB.playlists.init(App);
  App.playTrack(2); engine.time = 57;
  const before = loads.length, queue = JSON.stringify(App.state.queue), seq = engine.seq;
  el("btn-select").click();
  assert.equal(el("lib-add-selected").disabled, true);
  checkSong(w, 1).click();
  filterLibrary(w, "match"); el("lib-select-all").click();
  assert.equal(el("lib-selection-count").textContent, "3 selected");
  assert.equal(el("lib-add-selected").disabled, false);
  el("lib-add-selected").focus(); el("lib-add-selected").click();
  assert.match(el("playlist-description").textContent, /3 songs selected/);
  el("playlist-name").value = "Selected mix";
  el("playlist-name").form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  const playlist = w.SB.playlists.getAll()[0];
  assert.deepEqual(Array.from(playlist.tracks, track => track.id), tracks.slice(0, 3).map(track => track.id));
  assert.equal(JSON.stringify(App.state.queue), queue);
  assert.equal(loads.length, before); assert.equal(engine.seq, seq); assert.equal(engine.time, 57);
  assert.equal(App.state.isPlaying, true);
  assert.equal(el("lib-selection-count").textContent, "3 selected");
  assert.equal(w.document.activeElement, el("lib-add-selected"));
  el("lib-add-selected").click();
  assert.equal(el("playlist-body").querySelector('[data-playlist-id]').disabled, true);
  el("playlist-dialog-close").click();
  el("lib-selection-cancel").click();
  assert.equal(el("lib-add-selected").disabled, true);
});

test("bulk existing-playlist save and cancel leave a paused track and selection unchanged", async t => {
  const { w, App, el, engine, loads, context } = await setup(t);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/playlists.js"), "utf8"), context);
  w.SB.playlists.init(App);
  el("playlist-create").click();
  el("playlist-name").value = "Existing";
  el("playlist-name").form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  el("playlist-dialog-close").click();
  App.playTrack(3); engine.pause(); engine.time = 23;
  const before = loads.length;
  el("btn-select").click(); checkSong(w, 2).click(); checkSong(w, 0).click();
  el("lib-add-selected").click(); el("playlist-dialog-close").click();
  assert.equal(w.SB.playlists.getAll()[0].tracks.length, 0);
  assert.equal(el("lib-selection-count").textContent, "2 selected");
  el("lib-add-selected").click();
  el("playlist-body").querySelector('[data-playlist-id]').click();
  assert.deepEqual(Array.from(w.SB.playlists.getAll()[0].tracks, track => track.id), [tracks[0].id, tracks[2].id]);
  assert.equal(loads.length, before); assert.equal(engine.time, 23);
  assert.equal(App.state.isPlaying, false);
  assert.equal(App.state.queue.length, 4);
});

test("fullscreen enters/exits without changing playback and tracks Escape/native fullscreen changes", async t => {
  const { w, el, engine, App } = await setup(t);
  App.playTrack(1); engine.time = 42; const seq = engine.seq;
  let active = null;
  Object.defineProperty(w.document, "fullscreenElement", {get:()=>active});
  w.document.documentElement.requestFullscreen = async () => {active = w.document.documentElement;};
  w.document.exitFullscreen = async () => {active = null;};
  await el("ctl-fullscreen").onclick();
  assert.equal(el("ctl-fullscreen").getAttribute("aria-pressed"), "true");
  await el("ctl-fullscreen").onclick();
  assert.equal(el("ctl-fullscreen").getAttribute("aria-pressed"), "false");
  active = w.document.documentElement; w.document.dispatchEvent(new w.Event("fullscreenchange"));
  assert.equal(el("ctl-fullscreen").getAttribute("aria-label"), "Exit fullscreen");
  active = null; w.document.dispatchEvent(new w.Event("fullscreenchange"));
  assert.equal(el("ctl-fullscreen").getAttribute("aria-label"), "Enter fullscreen");
  assert.equal(engine.seq, seq); assert.equal(engine.time, 42); assert.equal(App.state.isPlaying, true);
});

test("denied fullscreen is handled without a page error or playback interruption", async t => {
  const { w, el, engine, App } = await setup(t);
  App.playTrack(0); const seq = engine.seq;
  w.document.documentElement.requestFullscreen = async () => {throw Error("Denied");};
  await el("ctl-fullscreen").onclick();
  assert.match(el("toast").textContent, /COULD NOT OPEN FULLSCREEN/);
  assert.equal(engine.seq, seq);
});

test("tab title is only SpotiBai and route crossfades never capture or slide the entire page", async t => {
  const { w } = await setup(t);
  assert.equal(w.document.title, "SpotiBai");
  const css = fs.readFileSync(path.join(__dirname, "../css/styles.css"), "utf8");
  assert.match(css, /:root \{ view-transition-name: none; \}/);
  assert.match(css, /\.views \{ view-transition-name: route-content;/);
  assert.match(css, /::view-transition-old\(route-content\)/);
  assert.doesNotMatch(css, /animation: vtIn|animation: vtOut|animation: viewIn 0\.32s/);
});

test("delayed native navigation callbacks cannot restore stale routes and scroll/focus are applied with the chosen view", async t => {
  const { w, App, el, engine } = await setup(t);
  App.playTrack(1); engine.time = 37; const seq = engine.seq;
  const callbacks = [], transitions = [];
  w.matchMedia = () => ({ matches: false });
  w.document.startViewTransition = apply => {
    callbacks.push(apply);
    let finish;
    const finished = new Promise(resolve => finish = resolve);
    const transition = { ready: Promise.resolve(), finished, skipped: false, skipTransition() { this.skipped = true; }, finish };
    transitions.push(transition); return transition;
  };
  const nav = name => w.document.querySelector(`.nav-item[data-view="${name}"]`).click();
  nav("search"); nav("library"); nav("home");
  callbacks.reverse().forEach(apply => apply());
  transitions.forEach(t => t.finish()); await sleep(40);
  assert.equal(App.state.view, "home");
  assert.equal(w.document.querySelectorAll('.view.active').length, 1);
  assert.equal(el("view-home").classList.contains("active"), true);
  assert.notEqual(w.document.activeElement, el("global-search"));
  assert.equal(el("view-search").getAttribute("aria-hidden"), "true");
  assert.equal(engine.seq, seq); assert.equal(engine.time, 37);
  assert.ok(transitions.every(t => t.skipped));
});

test("fallback crossfades keep outgoing content painted and clean up after rapid navigation", async t => {
  const { w, el } = await setup(t);
  w.matchMedia = () => ({ matches: false });
  const animations = [];
  w.Element.prototype.animate = function(frames, options) {
    let finish;
    const animation = { target: this, frames, options, finished: new Promise(resolve=>finish=resolve), finish, cancel() {} };
    animations.push(animation); return animation;
  };
  w.document.querySelector('.nav-item[data-view="library"]').click();
  assert.equal(el("view-library").classList.contains("active"), true);
  assert.equal(el("view-home").classList.contains("route-leaving"), true);
  assert.equal(el("view-home").inert, true);
  assert.equal(el("views").classList.contains("route-crossfading"), true);
  assert.equal(animations.length, 2);
  assert.equal(animations[0].options.duration, animations[1].options.duration);
  assert.deepEqual(Object.keys(animations[0].frames[0]), ["opacity"]);
  w.document.querySelector('.nav-item[data-view="search"]').click();
  assert.equal(el("view-home").classList.contains("route-leaving"), false);
  animations.forEach(a=>a.finish()); await sleep(0);
  assert.equal(w.document.querySelectorAll('.view.active').length, 1);
  assert.equal(el("view-search").classList.contains("active"), true);
  assert.equal(w.document.querySelectorAll('.route-leaving').length, 0);
  assert.equal(el("views").classList.contains("route-crossfading"), false);
});

test("same-screen navigation and reduced motion never start a new animation; route scroll positions are restored", async t => {
  const { w, el } = await setup(t);
  let calls = 0;
  w.document.startViewTransition = () => { ++calls; throw Error("not expected"); };
  el("views").scrollTop = 123;
  w.document.querySelector('.nav-item[data-view="home"]').click();
  assert.equal(el("views").scrollTop, 123);
  w.document.querySelector('.nav-item[data-view="library"]').click();
  el("views").scrollTop = 234;
  w.document.querySelector('.nav-item[data-view="home"]').click();
  assert.equal(el("views").scrollTop, 123);
  w.document.querySelector('.nav-item[data-view="library"]').click();
  assert.equal(el("views").scrollTop, 234);
  assert.equal(calls, 0);
});

test("a synchronously failing native transition falls back to a usable selected screen", async t => {
  const { w, el } = await setup(t);
  w.matchMedia = () => ({ matches: false });
  w.document.startViewTransition = () => { throw Error("not allowed"); };
  assert.doesNotThrow(()=>w.document.querySelector('.nav-item[data-view="library"]').click());
  assert.equal(el("view-library").classList.contains("active"), true);
  assert.equal(el("view-library").inert, false);
});

test("Tracks labels replace collection Queue copy without renaming saved storage or changing traversal", async t => {
  const { w, App, el } = await setup(t);
  assert.equal(w.document.querySelector('.lib-title').textContent, "Your Tracks");
  assert.equal(el("lib-search").placeholder, "Search tracks");
  assert.equal(el("ctl-queue").getAttribute("aria-label"), "Tracks");
  assert.doesNotMatch(w.document.body.textContent, /\bqueue\b/i);
  w.dispatchEvent(new w.Event("pagehide"));
  const saved = JSON.parse(w.localStorage.getItem("spotibai:queue"));
  assert.equal(saved.tracks.length, App.state.queue.length);
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [0,1,2,3]);
});

test("Add songs keyboard controls cannot trigger playback shortcuts, but Escape still cancels imports", async t => {
  const { w, App, engine, el } = await setup(t);
  App.playTrack(1); engine.time = 42;
  let canceled = 0;
  w.SB.spotifyImport = { cancel() { canceled++; } };
  App.openAddModal();
  const summary = el('sp-section').querySelector('summary'); summary.focus();
  const before = { seq: engine.seq, time: engine.time, playing: App.state.isPlaying, index: App.state.currentIndex };
  summary.dispatchEvent(new w.KeyboardEvent('keydown',{key:' ',bubbles:true}));
  summary.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowRight',shiftKey:true,bubbles:true}));
  assert.deepEqual({ seq: engine.seq, time: engine.time, playing: App.state.isPlaying, index: App.state.currentIndex },before);
  summary.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(el('add-modal').hidden,true);assert.equal(canceled,1);
});

async function savedPlaylistPage(t) {
  const s = await setup(t);
  s.w.localStorage.setItem('spotibai:playlists', JSON.stringify({v:1,playlists:[
    {id:'mix',name:'Saved Mix',tracks:[tracks[0],tracks[2]]},
    {id:'second',name:'Second Mix',tracks:[tracks[1]]}
  ]}));
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/playlists.js'),'utf8'),s.context);
  s.w.SB.playlists.init(s.App);
  return s;
}

test('saved playlist opens as a full content route, preserves playback and restores independent page scroll/history', async t => {
  const {w,App,engine,el} = await savedPlaylistPage(t);
  App.showView('library');el('views').scrollTop=123;App.playTrack(1);engine.time=37;
  const before={seq:engine.seq,time:engine.time,index:App.state.currentIndex};
  w.SB.playlists.openPlaylist('mix');
  assert.equal(App.state.view,'playlist:mix');assert.equal(el('view-playlist').classList.contains('active'),true);
  assert.equal(el('view-playlist').inert,false);assert.equal(el('view-library').inert,true);
  assert.equal(el('playlist-dialog').open,false);assert.equal(el('playlist-page-title').textContent,'Saved Mix');
  assert.equal(el('playlist-page-tracks').children.length,2);
  assert.deepEqual({seq:engine.seq,time:engine.time,index:App.state.currentIndex},before);
  el('views').scrollTop=86;el('nav-back').click();
  assert.equal(App.state.view,'library');assert.equal(el('views').scrollTop,123);
  el('nav-fwd').click();assert.equal(App.state.view,'playlist:mix');assert.equal(el('views').scrollTop,86);
  App.showView('playlist:second');assert.equal(el('playlist-page-title').textContent,'Second Mix');
  assert.equal(el('views').scrollTop,0);el('views').scrollTop=45;
  el('nav-back').click();assert.equal(el('playlist-page-title').textContent,'Saved Mix');assert.equal(el('views').scrollTop,86);
});

test('playlist page transport keeps the page open, traverses only saved tracks and syncs pause/shuffle/current row', async t => {
  const {w,App,el} = await savedPlaylistPage(t);
  w.SB.playlists.openPlaylist('mix');el('playlist-page-play').click();
  assert.equal(App.state.view,'playlist:mix');assert.deepEqual(Array.from(App.getPlaybackIndices()),[0,2]);
  assert.equal(el('playlist-page-play').getAttribute('aria-label'),'Pause playlist');
  assert.equal(el('playlist-page-tracks').querySelector('.is-current').dataset.playlistTrack,tracks[0].id);
  el('playlist-page-play').click();assert.equal(App.state.isPlaying,false);assert.equal(el('playlist-page-play').getAttribute('aria-label'),'Play playlist');
  el('playlist-page-shuffle').click();assert.equal(App.state.isShuffle,true);assert.equal(el('playlist-page-shuffle').getAttribute('aria-pressed'),'true');
  el('playlist-page-tracks').children[1].querySelector('.playlist-track-song').click();
  assert.equal(App.state.currentIndex,2);assert.equal(App.state.view,'playlist:mix');
  assert.equal(el('playlist-page-tracks').children[1].querySelector('.playlist-track-play').getAttribute('aria-current'),'true');
});

test('deleting a playlist confirms, keeps collection/playback intact and tolerates a stale history entry', async t => {
  const {w,App,engine,el} = await savedPlaylistPage(t);
  App.playTrack(1);engine.time=32;w.SB.playlists.openPlaylist('mix');
  const before=JSON.stringify(App.state.queue), seq=engine.seq;
  el('playlist-page-delete').click();assert.equal(el('playlist-dialog').open,true);
  [...el('playlist-body').querySelectorAll('button')].find(b=>b.textContent==='Remove').click();
  assert.equal(App.state.view,'library');assert.equal(el('playlist-dialog').open,false);
  assert.equal(JSON.stringify(App.state.queue),before);assert.equal(engine.seq,seq);assert.equal(engine.time,32);
  assert.doesNotThrow(()=>el('nav-back').click());assert.equal(App.state.view,'library');
  assert.equal(w.SB.playlists.hasPlaylist('mix'),false);assert.equal(w.SB.playlists.hasPlaylist('second'),true);
});

test('rapid deferred playlist transitions never render a stale playlist or steal focus from the final route',async t=>{
  const {w,App,el}=await savedPlaylistPage(t);
  App.showView('playlist:mix');el('views').scrollTop=73;App.showView('library');
  const callbacks=[],finishes=[];
  w.matchMedia=()=>({matches:false});
  w.document.startViewTransition=apply=>{callbacks.push(apply);let finish;const finished=new Promise(r=>finish=r);finishes.push(finish);return {finished,skipTransition(){},ready:Promise.resolve()}};
  App.showView('playlist:second');App.showView('home');
  callbacks.reverse().forEach(apply=>apply());finishes.forEach(f=>f());await sleep(40);
  assert.equal(el('view-home').classList.contains('active'),true);assert.equal(el('view-playlist').inert,true);
  assert.equal(el('playlist-page-title').textContent,'Saved Mix');assert.notEqual(w.document.activeElement,el('playlist-page-title'));
  w.matchMedia=()=>({matches:true});App.showView('playlist:mix');assert.equal(el('views').scrollTop,73);
});

test('main loading indicator follows buffering/play/pause and rejects stale or paused buffering events',async t=>{
  const {App,handlers,el,engine}=await setup(t);App.playTrack(0);const seq=engine.seq;
  handlers.state({state:'buffering',seq,wantsPlay:true});
  assert.equal(App.state.isBuffering,true);assert.equal(el('ctl-play').classList.contains('is-buffering'),true);
  assert.equal(el('ctl-play').getAttribute('aria-busy'),'true');assert.match(el('ctl-play').getAttribute('aria-label'),/Loading audio/);
  handlers.state({state:'playing',seq});assert.equal(el('ctl-play').classList.contains('is-buffering'),false);
  handlers.state({state:'buffering',seq,wantsPlay:true});el('ctl-play').click();
  assert.equal(App.state.isBuffering,false);assert.equal(App.state.isPlaying,false);
  handlers.state({state:'buffering',seq,wantsPlay:false});assert.equal(App.state.isBuffering,false);
  handlers.state({state:'buffering',seq:seq-1,wantsPlay:true});assert.equal(App.state.isBuffering,false);
  handlers.state({state:'paused',seq});assert.equal(el('ctl-play').getAttribute('aria-busy'),'false');
});

test('loading clears on blocked playback, stream failure and unavailable player; deliberate pre-cue never spins',async t=>{
  const {w,App,handlers,engine,el}=await setup(t);App.playTrack(0,{autoplay:false});assert.equal(App.state.isBuffering,false);
  handlers.state({state:'buffering',seq:engine.seq,wantsPlay:true});handlers.blocked({seq:engine.seq,reason:'autoplay'});
  assert.equal(App.state.isBuffering,false);assert.equal(el('ctl-play').getAttribute('aria-busy'),'false');
  handlers.state({state:'buffering',seq:engine.seq,wantsPlay:true});handlers.error({seq:engine.seq,code:101});assert.equal(App.state.isBuffering,false);
  handlers.state({state:'buffering',seq:engine.seq,wantsPlay:true});w.dispatchEvent(new w.Event('spotibai:player-unavailable'));assert.equal(App.state.isBuffering,false);
});

test('loading before player readiness is cancelable from the main button and OS pause without later autoplay',async t=>{
  const {App,engine,handlers,el,media}=await setup(t);let ready=false;engine.isReady=()=>ready;
  const loads=[];engine.load=(id,opts)=>loads.push({id,...opts});
  App.playTrack(0);assert.equal(App.state.isBuffering,true);el('ctl-play').click();assert.equal(App.state.isBuffering,false);
  ready=true;handlers.ready();assert.equal(loads.at(-1).autoplay,false);
  ready=false;App.togglePlay();assert.equal(App.state.isBuffering,true);media.pause();assert.equal(App.state.isBuffering,false);
  ready=true;handlers.ready();assert.equal(loads.at(-1).autoplay,false);
});
