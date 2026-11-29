const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const core = require("../js/player-core.js");
const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
const source = fs.readFileSync(
  path.join(__dirname, "../js/visuals.js"),
  "utf8",
);
const tracks = [
  "UqyT8IEBkvY",
  "OPf0YbXqDm0",
  "fJ9rUzIMcZQ",
  "y6120QOlsfU",
  "dQw4w9WgXcQ",
].map((id, i) => ({ id, title: `Song ${i}`, artist: "Artist" }));

function setup(t, options = {}) {
  const dom = new JSDOM(html, {
    url: "https://spotibai.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  w.innerWidth = options.width || 1440;
  w.innerHeight = 900;
  const media = { matches: !!options.reduced, addEventListener() {} };
  w.matchMedia = () => media;
  const timers = new Map();
  let timerId = 0;
  w.setTimeout = (fn) => {
    timers.set(++timerId, fn);
    return timerId;
  };
  w.clearTimeout = (id) => timers.delete(id);
  if (options.prefs)
    w.localStorage.setItem(
      "spotibai:mini-player",
      JSON.stringify(options.prefs),
    );
  const calls = [];
  const clock = { current: 12, duration: 200 };
  let snapshot = {
    key: "song-0",
    trackId: tracks[0].id,
    status: "loading",
    lines: [],
    synced: false,
    offset: 0,
    lead: 0.1,
  };
  w.PlayerCore = core;
  w.SB = {
    art: {
      makeImg(track) {
        const img = w.document.createElement("img");
        if (track) {
          img.dataset.trackId = track.id;
          img.src = `https://i.ytimg.com/vi/${track.id}/hqdefault.jpg`;
        }
        return img;
      },
    },
    lyrics: {
      snapshot: () => snapshot,
      refreshForCurrent: (force) => calls.push(["lyrics", force]),
    },
  };
  const App = {
    state: {
      queue: tracks.slice(),
      currentIndex: 0,
      isPlaying: false,
      view: "home",
    },
    displayCase: (text) => text,
    times: () => clock,
    togglePlay: () => calls.push(["play"]),
    nextTrack: () => calls.push(["next"]),
    prevTrack: () => calls.push(["prev"]),
    seekToSeconds: (sec) => calls.push(["seek", sec]),
  };
  vm.runInContext(source, dom.getInternalVMContext());
  const visuals = w.SB.visuals;
  visuals.init(App);
  visuals.renderCollage();
  visuals.renderPlayer();
  return {
    w,
    App,
    visuals,
    calls,
    clock,
    timers,
    media,
    el: (id) => w.document.getElementById(id),
    lyrics(value) {
      snapshot = { ...snapshot, ...value };
      visuals.updateLyrics();
    },
    tick() {
      const [id, fn] = timers.entries().next().value;
      timers.delete(id);
      fn();
    },
  };
}

test("queue collage rotates through all tracks and updates after edits", (t) => {
  const { App, visuals, el, tick } = setup(t);
  const visibleIds = () =>
    [...el("hero-mosaic").querySelectorAll(".hero-tile")].map(
      (tile) => tile.lastChild.dataset.trackId,
    );
  assert.deepEqual(
    visibleIds(),
    tracks.slice(0, 4).map((track) => track.id),
  );
  tick();
  assert.deepEqual(
    visibleIds(),
    tracks.slice(1, 5).map((track) => track.id),
  );
  tick();
  assert.equal(
    el("hero-mosaic").querySelectorAll("img").length,
    8,
    "only outgoing/incoming images retained",
  );
  App.state.queue = [tracks[2]];
  visuals.renderCollage();
  assert.equal(el("hero-mosaic").dataset.count, "1");
  assert.deepEqual(visibleIds(), [tracks[2].id]);
  App.state.queue = [];
  visuals.renderCollage();
  assert.equal(el("hero-mosaic").children.length, 0);
});

test("collage respects reduced motion and pauses in other views", async (t) => {
  const { w, App, timers, media, el } = setup(t, { reduced: true });
  assert.equal(timers.size, 0);
  media.matches = false;
  App.state.view = "search";
  el("view-home").classList.remove("active");
  await Promise.resolve();
  assert.equal(timers.size, 0);
  App.state.view = "home";
  el("view-home").classList.add("active");
  await Promise.resolve();
  assert.equal(timers.size, 1);
  Object.defineProperty(w.document, "hidden", {
    value: true,
    configurable: true,
  });
  w.document.dispatchEvent(new w.Event("visibilitychange"));
  assert.equal(timers.size, 0);
});

test("mini-player shares transport, seeks and reflects playback/track changes", (t) => {
  const { w, App, visuals, calls, clock, el } = setup(t);
  assert.equal(visuals.isOpen(), true);
  assert.equal(el("mini-title").textContent, "Song 0");
  assert.equal(el("mini-art").dataset.trackId, tracks[0].id);
  for (const id of ["mini-play", "mini-next", "mini-prev"]) el(id).click();
  assert.deepEqual(calls.slice(-3), [["play"], ["next"], ["prev"]]);
  el("mini-seek").value = "500";
  el("mini-seek").dispatchEvent(new w.Event("input"));
  el("mini-seek").dispatchEvent(new w.Event("change"));
  assert.deepEqual(calls.at(-1), ["seek", 100]);
  clock.current = 100;
  visuals.updateProgress();
  assert.equal(el("mini-seek").value, "500");
  App.state.isPlaying = true;
  App.state.currentIndex = 1;
  visuals.renderPlayer();
  assert.equal(el("mini-play").getAttribute("aria-label"), "Pause");
  assert.equal(el("mini-player").classList.contains("playing"), true);
  assert.equal(el("mini-art").dataset.trackId, tracks[1].id);
  assert.equal(el("mini-title").textContent, "Song 1");
});

test("art modes, close/reopen, keyboard dragging and viewport clamping persist", (t) => {
  const { w, visuals, el } = setup(t);
  for (const mode of ["square", "hidden", "vinyl"]) {
    const button = w.document.querySelector(`[data-mini-art="${mode}"]`);
    button.click();
    assert.equal(el("mini-player").dataset.art, mode);
    assert.equal(button.getAttribute("aria-pressed"), "true");
    assert.equal(
      JSON.parse(w.localStorage.getItem("spotibai:mini-player")).art,
      mode,
    );
  }
  el("mini-drag").dispatchEvent(
    new w.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
  );
  assert.equal(el("mini-player").style.left, "8px");
  el("mini-close").click();
  assert.equal(visuals.isOpen(), false);
  assert.equal(w.document.activeElement.id, "ctl-mini");
  el("ctl-mini").click();
  assert.equal(visuals.isOpen(), true);
  w.innerWidth = 600;
  w.dispatchEvent(new w.Event("resize"));
  assert.equal(el("mini-player").hidden, true);
  w.innerWidth = 1200;
  w.dispatchEvent(new w.Event("resize"));
  assert.equal(visuals.isOpen(), true);
  el("mini-player").dispatchEvent(
    new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  assert.equal(visuals.isOpen(), false);
});

test("saved preferences restore and mobile does not request compact lyrics", (t) => {
  const { visuals, el, calls } = setup(t, {
    width: 600,
    prefs: { open: true, art: "square", x: -900, y: -50 },
  });
  assert.equal(visuals.isOpen(), false);
  assert.equal(el("mini-player").dataset.art, "square");
  assert.equal(calls.length, 0);
});

test("synced lyrics highlight, use the latest offset when seeking, and never show a stale song", (t) => {
  const { visuals, lyrics, el, clock, calls, App } = setup(t);
  const lines = [
    { time: 0, text: "First line" },
    { time: 10, text: "Second line" },
    { time: 20, text: "Last line" },
  ];
  lyrics({ status: "ok", synced: true, lines });
  assert.equal(
    el("mini-lyrics").querySelector(".active").textContent,
    "Second line",
  );
  assert.equal(el("mini-lyrics-tag").textContent, "SYNCED");
  lyrics({ offset: 2 });
  el("mini-lyrics").children[1].click();
  assert.deepEqual(calls.at(-1), ["seek", 12]);
  clock.current = 25;
  visuals.updateProgress();
  assert.equal(
    el("mini-lyrics").querySelector('[aria-current="true"]').textContent,
    "Last line",
  );
  App.state.currentIndex = 1;
  visuals.renderPlayer();
  assert.equal(el("mini-lyrics").textContent, "Finding the words…");
  assert.equal(el("mini-lyrics").querySelectorAll("button").length, 0);
});

test("plain lyrics, instrumentals, network failures and empty queues have safe states", (t) => {
  const { lyrics, visuals, App, el, calls } = setup(t);
  lyrics({
    status: "ok",
    synced: false,
    lines: [{ text: "<img src=x onerror=alert(1)>" }],
  });
  assert.equal(el("mini-lyrics").querySelectorAll("img").length, 0);
  assert.match(el("mini-lyrics").textContent, /<img/);
  assert.equal(el("mini-lyrics-tag").textContent, "PLAIN");
  lyrics({ status: "instrumental" });
  assert.match(el("mini-lyrics").textContent, /instrumental/);
  lyrics({ status: "error" });
  assert.equal(el("mini-retry").hidden, false);
  el("mini-retry").click();
  assert.deepEqual(calls.at(-1), ["lyrics", true]);
  App.state.queue = [];
  visuals.renderPlayer();
  assert.equal(el("mini-play").disabled, true);
  assert.equal(el("mini-seek").disabled, true);
  assert.match(el("mini-lyrics").textContent, /Add a song/);
});

test("pointer dragging is captured, bounded and saved", (t) => {
  const { w, el } = setup(t);
  const handle = el("mini-drag");
  let captured;
  handle.setPointerCapture = (id) => {
    captured = id;
  };
  el("mini-player").getBoundingClientRect = () => ({
    left: 100,
    top: 100,
    width: 300,
    height: 600,
  });
  const pointer = (type, x, y) => {
    const event = new w.Event(type);
    Object.assign(event, { pointerId: 7, button: 0, clientX: x, clientY: y });
    handle.dispatchEvent(event);
  };
  pointer("pointerdown", 110, 110);
  assert.equal(captured, 7);
  pointer("pointermove", 5000, -500);
  assert.equal(el("mini-player").style.left, "1132px");
  assert.equal(el("mini-player").style.top, "8px");
  pointer("pointerup", 5000, -500);
  const saved = JSON.parse(w.localStorage.getItem("spotibai:mini-player"));
  assert.equal(saved.x, 1132);
  assert.equal(saved.y, 8);
  pointer("pointermove", 200, 200);
  assert.equal(
    el("mini-player").style.left,
    "1132px",
    "dragging stops on release",
  );
});

test("restored closed player stays closed until reopened", (t) => {
  const { visuals, el, calls } = setup(t, {
    prefs: { open: false, art: "hidden", x: -1000, y: -1000 },
  });
  assert.equal(visuals.isOpen(), false);
  assert.equal(el("mini-player").dataset.art, "hidden");
  assert.equal(calls.length, 0);
  el("ctl-mini").click();
  assert.equal(visuals.isOpen(), true);
  assert.equal(el("mini-player").style.left, "8px");
  assert.equal(el("mini-player").style.top, "8px");
  assert.deepEqual(calls.at(-1), ["lyrics", undefined]);
});
