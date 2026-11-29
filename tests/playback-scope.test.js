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

async function setup(t) {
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

test("search traversal uses matching original indices without replacing or persisting a filtered queue", async (t) => {
  const { w, App, query, current, engine, ended } = await setup(t);
  const queue = App.state.queue;
  App.playTrack(1);
  query("Group");
  assert.equal(
    current(),
    0,
    "a nonmatching playing song switches into the results",
  );
  assert.equal(App.state.isPlaying, true);
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [0, 2]);
  App.nextTrack();
  assert.equal(current(), 2);
  ended();
  assert.equal(current(), 0, "auto-advance wraps within matches");
  App.prevTrack();
  assert.equal(current(), 2);
  engine.time = 20;
  App.prevTrack();
  assert.equal(current(), 2);
  assert.equal(
    engine.time,
    0,
    "previous restarts the current matching song after four seconds",
  );
  assert.equal(App.state.queue, queue);
  assert.deepEqual(
    App.state.queue.map((track) => track.id),
    tracks.map((track) => track.id),
  );
  w.dispatchEvent(new w.Event("pagehide"));
  assert.equal(
    JSON.parse(w.localStorage.getItem("spotibai:queue")).tracks.length,
    4,
  );
});

test("leaving Search or clearing its query immediately restores full queue traversal", async (t) => {
  const { App, query, leave, current, engine } = await setup(t);
  App.playTrack(0);
  query("Group");
  App.nextTrack();
  assert.equal(current(), 2);
  const seq = engine.seq;
  leave("library");
  assert.equal(engine.seq, seq, "exiting does not restart the current song");
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [0, 1, 2, 3]);
  App.nextTrack();
  assert.equal(current(), 3);
  query("Group");
  assert.equal(current(), 0);
  query("");
  App.nextTrack();
  assert.equal(current(), 1);
});

test("a query edit keeps a still-matching song at its current time; paused filtering never autoplays", async (t) => {
  const { App, query, current, engine } = await setup(t);
  App.playTrack(0);
  query("Group");
  engine.time = 25;
  const seq = engine.seq;
  query("Match");
  assert.equal(engine.seq, seq);
  assert.equal(engine.time, 25);
  engine.pause();
  query("Last Song");
  assert.equal(current(), 3);
  assert.equal(App.state.isPlaying, false);
});

test("empty results stop playback and cannot fall through through play/next/previous/repeat", async (t) => {
  const { App, query, current, engine, ended, el, leave } = await setup(t);
  App.playTrack(0);
  query("no such song");
  assert.equal(engine.currentId, null);
  assert.equal(App.state.isPlaying, false);
  const seq = engine.seq;
  App.togglePlay();
  App.nextTrack();
  App.prevTrack();
  App.state.isRepeat = true;
  ended();
  assert.equal(engine.currentId, null);
  assert.equal(current(), 0);
  assert.match(el("search-playback-note").textContent, /No matching songs/);
  assert.equal(el("rp-list").children.length, 0);
  assert.ok(engine.seq >= seq);
  leave();
  App.togglePlay();
  assert.equal(engine.currentId, tracks[0].id);
});

test("shuffle and shuffle-history previous cannot select unrelated songs; original bags/history survive", async (t) => {
  const { App, query, current, leave } = await setup(t);
  App.state.isShuffle = true;
  App.state.shuffleBag = [tracks[3].id, tracks[1].id];
  App.state.playHistory = [tracks[1].id];
  App.playTrack(0, { recordHistory: false });
  query("Group");
  for (let i = 0; i < 8; i++) {
    App.nextTrack();
    assert.ok([0, 2].includes(current()));
    App.prevTrack();
    assert.ok([0, 2].includes(current()));
  }
  assert.deepEqual(Array.from(App.state.shuffleBag), [
    tracks[3].id,
    tracks[1].id,
  ]);
  assert.deepEqual(Array.from(App.state.playHistory), [tracks[1].id]);
  leave();
  App.nextTrack();
  assert.equal(current(), 3, "normal shuffle resumes its original pending bag");
});

test("repeat-one, media-session controls and explicit out-of-scope requests stay in search matches", async (t) => {
  const { App, query, current, media, ended, engine } = await setup(t);
  App.playTrack(0);
  query("Group");
  App.state.isRepeat = true;
  engine.time = 175;
  ended();
  assert.equal(current(), 0);
  assert.equal(engine.time, 0);
  media.nexttrack();
  assert.equal(current(), 2);
  media.previoustrack();
  assert.equal(current(), 0);
  App.playTrack(3);
  assert.equal(
    current(),
    0,
    "import/other controls cannot bypass a nonempty active filter",
  );
});

test("single-result search, failed results and removals never escape to unrelated tracks", async (t) => {
  const { App, query, current, engine } = await setup(t);
  App.playTrack(0);
  query("First Match");
  App.nextTrack();
  assert.equal(current(), 0);
  App.state.queue[0].failed = true;
  App.nextTrack();
  assert.equal(engine.currentId, null);
  assert.equal(App.state.queue[1].failed, undefined);
  App.playTrack(0);
  App.removeIndex(0);
  assert.equal(engine.currentId, null);
  assert.deepEqual(
    App.state.queue.map((track) => track.id),
    tracks.slice(1).map((track) => track.id),
  );
});

test("queue edits/metadata changes recompute matches and lyric prefetch predicts within the scope", async (t) => {
  const { App, query, current } = await setup(t);
  App.playTrack(0);
  query("Group");
  assert.equal(App.predictNextTrackIndex(), 2);
  App.state.queue[0].artist = "Different";
  App.renderAll();
  assert.equal(current(), 2);
  assert.equal(App.predictNextTrackIndex(), 2);
  App.state.queue[1].artist = "Group";
  App.renderAll();
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [1, 2]);
  App.nextTrack();
  assert.equal(current(), 1);
});

test("error-skip stays inside results and stale errors do not mark the current song", async (t) => {
  const { App, query, handlers, engine, current } = await setup(t);
  App.playTrack(0);
  query("Group");
  handlers.error({ code: 100, seq: engine.seq - 1 });
  assert.equal(App.state.queue[0].failed, undefined);
  handlers.error({ code: 100, seq: engine.seq });
  await sleep(430);
  assert.equal(current(), 2);
  handlers.error({ code: 100, seq: engine.seq });
  await sleep(430);
  assert.equal(engine.currentId, null);
  assert.equal(App.state.isPlaying, false);
});

test("back/forward and delayed Search focus cannot reactivate a filter after leaving", async (t) => {
  const { App, query, leave, el } = await setup(t);
  query("Group");
  leave();
  await sleep(50);
  assert.equal(App.state.view, "home");
  el("nav-back").click();
  assert.equal(App.state.view, "search");
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [0, 2]);
  el("nav-fwd").click();
  assert.equal(App.state.view, "home");
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [0, 1, 2, 3]);
});

test("blocked background start preserves selection and queue; Resume is a real play request without a skip", async (t) => {
  const { w, App, engine, handlers, el, loads, current } = await setup(t);
  App.playTrack(1);
  const before = loads.length;
  const seq = engine.seq;
  handlers.blocked({ seq, reason: "background" });
  assert.equal(current(), 1);
  assert.equal(App.state.isPlaying, false);
  assert.equal(App.state.queue.some((track) => track.failed), false);
  assert.equal(el("playback-notice").hidden, false);
  assert.match(el("playback-notice-text").textContent, /queue is kept/);
  assert.equal(w.navigator.mediaSession.playbackState, "paused");
  el("playback-resume").click();
  assert.equal(current(), 1);
  assert.equal(engine.seq, seq);
  assert.equal(loads.length, before, "no next/load or queue restart");
  assert.equal(App.state.isPlaying, true);
  assert.equal(el("playback-notice").hidden, true);
  assert.equal(w.navigator.mediaSession.playbackState, "playing");
});

test("autoplay policy blocking is not a track error; stale blocked/ended events cannot affect a new song", async (t) => {
  const { App, engine, handlers, el, media, current } = await setup(t);
  App.playTrack(0);
  const old = engine.seq;
  App.playTrack(1);
  handlers.blocked({ seq: old, reason: "autoplay" });
  handlers.ended({ seq: old });
  assert.equal(current(), 1);
  assert.equal(App.state.isPlaying, true);
  assert.equal(el("playback-notice").hidden, true);
  handlers.blocked({ seq: engine.seq, reason: "autoplay" });
  assert.equal(App.state.queue[1].failed, undefined);
  assert.match(el("playback-notice-text").textContent, /browser blocked playback/);
  media.play();
  assert.equal(el("playback-notice").hidden, true);
  assert.equal(current(), 1);
  assert.equal(App.state.isPlaying, true);
});

test("hidden-page ended events still traverse Search matches and repeat without a visual frame", async (t) => {
  const { w, App, query, engine, handlers, current, el } = await setup(t);
  Object.defineProperty(w.document, "hidden", { value: true });
  App.playTrack(0);
  query("match");
  handlers.ended({ seq: engine.seq });
  assert.equal(current(), 2);
  el("ctl-repeat").click();
  const seq = engine.seq;
  engine.time = 179;
  handlers.ended({ seq });
  assert.equal(current(), 2);
  assert.equal(engine.time, 0);
  assert.equal(engine.seq, seq);
});
