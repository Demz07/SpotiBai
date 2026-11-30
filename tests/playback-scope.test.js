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
  function choose(index = 0) {
    el("search-results").querySelector(`.tr[data-idx="${index}"]`).click();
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
    choose,
    leave,
    current,
    ended,
  };
}

test("typing, editing, no matches, Enter and clearing never interrupt a nonmatching playing song", async t => {
  const { w, App, query, current, engine, loads, el, leave } = await setup(t);
  App.playTrack(1);
  engine.time = 37;
  const seq = engine.seq, count = loads.length;
  for (const value of ["G", "Group", "First Match", "no such song", ""]) {
    query(value);
    el("global-search").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    App.renderAll();
    assert.equal(current(), 1);
    assert.equal(engine.seq, seq);
    assert.equal(engine.time, 37);
    assert.equal(loads.length, count);
    assert.equal(App.state.isPlaying, true);
    assert.deepEqual(Array.from(App.getPlaybackIndices()), [0, 1, 2, 3]);
  }
  leave();
  el("nav-back").click();
  assert.equal(engine.seq, seq);
});

test("paused searches leave the chosen song, clock and paused state unchanged", async t => {
  const { App, query, engine, current } = await setup(t);
  App.playTrack(1); engine.pause(); engine.time = 42;
  const seq = engine.seq;
  for (const value of ["Group", "Last Song", "missing"]) {
    query(value);
    assert.equal(current(), 1);
    assert.equal(engine.seq, seq);
    assert.equal(engine.time, 42);
    assert.equal(App.state.isPlaying, false);
  }
});

test("only an explicitly chosen search result captures matching traversal without replacing the queue", async t => {
  const { w, App, query, choose, current, engine, ended } = await setup(t);
  const queue = App.state.queue;
  App.playTrack(1);
  query("Group");
  assert.equal(current(), 1);
  choose(2);
  assert.equal(current(), 2, "user can choose a result other than the first");
  assert.equal(App.state.isPlaying, true);
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [0, 2]);
  ended(); assert.equal(current(), 0);
  App.prevTrack(); assert.equal(current(), 2);
  engine.time = 20; App.prevTrack();
  assert.equal(current(), 2); assert.equal(engine.time, 0);
  assert.equal(App.state.queue, queue);
  assert.deepEqual(App.state.queue.map(t => t.id), tracks.map(t => t.id));
  w.dispatchEvent(new w.Event("pagehide"));
  assert.equal(JSON.parse(w.localStorage.getItem("spotibai:queue")).tracks.length, 4);
});

test("further searches keep selected playback scope until another result is chosen or search is cleared", async t => {
  const { App, query, choose, current, engine, el, leave } = await setup(t);
  query("Group"); choose(2);
  engine.time = 25; const seq = engine.seq;
  query("Last Song");
  assert.equal(current(), 2); assert.equal(engine.seq, seq); assert.equal(engine.time, 25);
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [0, 2]);
  query("no such song");
  assert.match(el("search-playback-note").textContent, /continues unchanged/);
  App.nextTrack(); assert.equal(current(), 0);
  query("Last Song"); choose(3);
  assert.equal(current(), 3);
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [3]);
  query("");
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [0, 1, 2, 3]);
  const after = engine.seq; leave();
  assert.equal(engine.seq, after);
});

test("browsing a search without selection keeps normal automatic queue progression", async t => {
  const { App, query, current, ended } = await setup(t);
  App.playTrack(1);
  query("First Match"); ended();
  assert.equal(current(), 2, "does not jump to the first search result");
  query("nothing matches"); ended();
  assert.equal(current(), 3);
});

test("search result Play button and keyboard activation are explicit choices; Enter in input only focuses", async t => {
  const { w, App, query, current, engine, el } = await setup(t);
  App.playTrack(1); query("Group");
  const seq = engine.seq;
  el("global-search").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.equal(engine.seq, seq);
  assert.equal(w.document.activeElement, el("search-results").querySelector('.tr'));
  el("search-results").querySelector('.tr[data-idx="2"] .row-play').click();
  assert.equal(current(), 2); assert.equal(App.state.isPlaying, true);
  el("search-results").querySelector('.tr[data-idx="0"]').dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.equal(current(), 0);
});

test("selected search shuffle/history remain separate from the main queue", async t => {
  const { App, query, choose, current, leave } = await setup(t);
  App.state.isShuffle = true;
  App.state.shuffleBag = [tracks[3].id, tracks[1].id];
  App.state.playHistory = [tracks[1].id];
  query("Group"); choose(0);
  for (let i = 0; i < 8; i++) {
    App.nextTrack(); assert.ok([0, 2].includes(current()));
    App.prevTrack(); assert.ok([0, 2].includes(current()));
  }
  assert.deepEqual(Array.from(App.state.shuffleBag), [tracks[3].id, tracks[1].id]);
  assert.deepEqual(Array.from(App.state.playHistory), [tracks[1].id]);
  leave(); App.nextTrack(); assert.equal(current(), 3);
});

test("repeat, media controls and failures respect explicitly selected search matches", async t => {
  const { App, query, choose, media, ended, engine, current, handlers } = await setup(t);
  query("Group"); choose(0);
  App.state.isRepeat = true; engine.time = 175; ended();
  assert.equal(current(), 0); assert.equal(engine.time, 0);
  media.nexttrack(); assert.equal(current(), 2);
  media.previoustrack(); assert.equal(current(), 0);
  App.state.isRepeat = false;
  handlers.error({ code: 100, seq: engine.seq - 1 });
  assert.equal(App.state.queue[0].failed, undefined);
  handlers.error({ code: 100, seq: engine.seq });
  await sleep(430); assert.equal(current(), 2);
  handlers.error({ code: 100, seq: engine.seq });
  await sleep(430); assert.equal(engine.currentId, null);
});

test("metadata changes never interrupt a selected song; next-track prediction uses the chosen scope", async t => {
  const { App, query, choose, current, engine } = await setup(t);
  query("Group"); choose(0);
  assert.equal(App.predictNextTrackIndex(), 2);
  const seq = engine.seq;
  App.state.queue[0].artist = "Different"; App.renderAll();
  assert.equal(current(), 0); assert.equal(engine.seq, seq);
  assert.equal(App.predictNextTrackIndex(), 2);
  App.state.queue[1].artist = "Group"; App.renderAll();
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [1, 2]);
  App.nextTrack(); assert.equal(current(), 1);
});

test("back/forward and delayed focus never activate playback from a remembered query", async t => {
  const { App, query, leave, el, engine } = await setup(t);
  App.playTrack(1); const seq = engine.seq;
  query("Group"); leave(); await sleep(50);
  assert.equal(App.state.view, "home");
  el("nav-back").click();
  assert.equal(App.state.view, "search");
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [0, 1, 2, 3]);
  assert.equal(engine.seq, seq);
  el("nav-fwd").click();
  assert.equal(App.state.view, "home");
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
  assert.match(el("playback-notice-text").textContent, /tracks are kept/);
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
  const { w, App, query, choose, engine, handlers, current, el } = await setup(t);
  Object.defineProperty(w.document, "hidden", { value: true });
  query("match"); choose(0);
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


test("removing the only explicitly selected match cannot escape into unrelated songs", async t => {
  const { App, query, choose, engine } = await setup(t);
  query("First Match"); choose(0);
  App.removeIndex(0);
  assert.equal(engine.currentId, null);
  assert.equal(App.state.isPlaying, false);
  assert.deepEqual(App.state.queue.map(track => track.id), tracks.slice(1).map(track => track.id));
});

test("choosing the current search match updates the scope without reloading or seeking it", async t => {
  const { App, query, choose, engine, el } = await setup(t);
  App.playTrack(0); engine.pause(); engine.time = 33;
  query("Group"); const seq = engine.seq;
  choose(0);
  assert.equal(engine.seq, seq);
  assert.equal(engine.time, 33);
  assert.equal(App.state.isPlaying, true);
  assert.deepEqual(Array.from(App.getPlaybackIndices()), [0, 2]);
  assert.match(el("search-playback-note").textContent, /selected search matches/);
});


test("search help stays concise and never advertises first-match autoplay", () => {
  const dom = new JSDOM(html);
  const card = dom.window.document.querySelector("#search-tips .tip-card");
  assert.equal(card.querySelector(".tip-shortcut"), null);
  assert.doesNotMatch(card.textContent, /play the first match/i);
  assert.equal(card.querySelector(".tip-footnote").textContent, "Your music keeps playing. Choose a result to play it.");
  dom.window.close();
});
