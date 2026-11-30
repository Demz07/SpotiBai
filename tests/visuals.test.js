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
  let documentOpen = options.documentOpen !== false;
  w.PlayerCore = core;
  w.SB = {
    pip: {
      isDocumentOpen: () => documentOpen,
      getDocument: () => null,
      syncPlayback() {},
      close() {
        documentOpen = false;
        w.SB.visuals.syncVisibility();
      },
    },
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
    setOpen(value) {
      documentOpen = value;
      visuals.syncVisibility();
    },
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

test("art modes persist and the shared player closes without an obsolete toggle", (t) => {
  const { w, visuals, el, setOpen } = setup(t);
  assert.equal(el("ctl-mini"), null);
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
  el("mini-close").click();
  assert.equal(visuals.isOpen(), false);
  setOpen(true);
  assert.equal(visuals.isOpen(), true);
  w.innerWidth = 390;
  assert.equal(
    visuals.isOpen(),
    true,
    "PiP is not limited by source viewport width",
  );
  el("mini-player").dispatchEvent(
    new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  assert.equal(visuals.isOpen(), false);
});

test("legacy open preferences never resurrect the removed in-tab overlay", (t) => {
  const { visuals, el, calls } = setup(t, {
    documentOpen: false,
    prefs: { open: true, art: "square", x: 20, y: 30 },
  });
  assert.equal(visuals.isOpen(), false);
  assert.equal(el("mini-player").hidden, true);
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

test("lyrics display preference defaults on, validates stored values and restores a saved choice", (t) => {
  for (const prefs of [{ art: "square" }, { lyrics: "false" }, { lyrics: false }]) {
    const { visuals, el, w } = setup(t, { prefs });
    const expected = prefs.lyrics !== false;
    assert.equal(visuals.getLyricsVisible(), expected);
    assert.equal(el("mini-lyrics-section").hidden, !expected);
    assert.equal(el("mini-lyrics-toggle").getAttribute("aria-expanded"), String(expected));
    visuals.setLyricsVisible(!expected);
    const saved = JSON.parse(w.localStorage.getItem("spotibai:mini-player"));
    assert.equal(saved.lyrics, !expected);
    const restored = setup(t, { prefs: saved });
    assert.equal(restored.visuals.getLyricsVisible(), !expected);
    assert.equal(restored.el("mini-lyrics-section").hidden, expected);
  }
});

test("hidden lyrics catch up to the latest track and clock when shown without restarting playback", (t) => {
  const { visuals, el, App, lyrics, calls, clock } = setup(t);
  el("mini-lyrics-toggle").click();
  assert.equal(el("mini-lyrics-section").hidden, true);
  assert.equal(el("pip-lyrics").value, "hide");
  App.state.currentIndex = 1;
  clock.current = 24;
  lyrics({ trackId: tracks[1].id, key: "next", status: "ok", synced: true,
    offset: 0, lead: 0, lines: [{ time: 0, text: "Start of next song" }, { time: 20, text: "Now singing" }] });
  el("mini-lyrics-toggle").click();
  assert.equal(el("mini-lyrics-section").hidden, false);
  assert.equal(el("mini-lyrics").querySelector(".active").textContent, "Now singing");
  el("mini-lyrics").querySelector(".active").click();
  assert.deepEqual(calls.at(-1), ["seek", 20]);
  assert.equal(calls.some(([action]) => ["play", "next", "prev", "lyrics"].includes(action)), false);
  assert.equal(visuals.getLyricsVisible(), true);
});

test("library hero collage rotates through the whole library, follows edits, and restores its empty fallback", async (t) => {
  const { App, visuals, el, tick, timers } = setup(t);
  App.state.view = "library";
  el("view-home").classList.remove("active");
  el("view-library").classList.add("active");
  await Promise.resolve();
  assert.equal(timers.size, 1, "home and library share one animation timer");
  const mosaic = el("lib-hero-mosaic");
  const seen = new Set();
  for (let i = 0; i < tracks.length; i++) {
    for (const tile of mosaic.children) seen.add(tile.lastChild.dataset.trackId);
    tick();
  }
  assert.deepEqual([...seen].sort(), tracks.map((track) => track.id).sort());
  assert.equal(mosaic.querySelectorAll(".hero-tile > img:last-child.collage-in").length, 4);
  assert.equal(mosaic.querySelectorAll("img").length, 8, "bounded outgoing/incoming images");
  App.state.queue = [tracks[3], tracks[3], tracks[4]];
  visuals.renderCollage();
  assert.equal(mosaic.dataset.count, "2");
  assert.equal(mosaic.children.length, 2);
  App.state.queue = [tracks[1]];
  visuals.renderCollage();
  assert.equal(mosaic.dataset.count, "1");
  assert.equal(mosaic.children[0].lastChild.dataset.trackId, tracks[1].id);
  assert.equal(timers.size, 0);
  App.state.queue = [];
  visuals.renderCollage();
  assert.equal(mosaic.children.length, 0);
  assert.equal(mosaic.parentElement.classList.contains("has-collage"), false);
});

test("library collage pauses off-route, in background and with reduced motion", async (t) => {
  const { App, el, w, media, timers } = setup(t);
  App.state.view = "library";
  el("view-home").classList.remove("active");
  el("view-library").classList.add("active");
  await Promise.resolve();
  assert.equal(timers.size, 1);
  media.matches = true;
  w.document.dispatchEvent(new w.Event("visibilitychange"));
  assert.equal(timers.size, 0);
  media.matches = false;
  Object.defineProperty(w.document, "hidden", { value: true, configurable: true });
  w.document.dispatchEvent(new w.Event("visibilitychange"));
  assert.equal(timers.size, 0);
  Object.defineProperty(w.document, "hidden", { value: false, configurable: true });
  w.document.dispatchEvent(new w.Event("visibilitychange"));
  assert.equal(timers.size, 1);
  App.state.view = "search";
  el("view-library").classList.remove("active");
  await Promise.resolve();
  assert.equal(timers.size, 0);
});

const displayLines = [0, 10, 20, 30, 40].map((time, i) => ({ time, text: `Line number ${i}` }));

test("floating scroll/focus views apply the saved size and alignment without changing playback", (t) => {
  const { lyrics, visuals, clock, el, calls } = setup(t);
  clock.current = 22;
  lyrics({ status: "ok", synced: true, lines: displayLines, lead: 0, offset: 0,
    options: { view: "scroll", size: "s", align: "center" } });
  const container = el("mini-lyrics");
  assert.equal(container.dataset.view, "scroll");
  assert.equal(container.dataset.size, "s");
  assert.equal(container.dataset.align, "center");
  assert.equal([...container.children].filter((row) => !row.hidden).length, 5);
  lyrics({ options: { view: "focus", size: "l", align: "left" } });
  assert.equal(container.dataset.view, "focus");
  assert.equal(container.dataset.size, "l");
  assert.equal(container.dataset.align, "left");
  assert.deepEqual([...container.children].filter((row) => !row.hidden).map((row) => row.textContent),
    ["Line number 1", "Line number 2", "Line number 3"]);
  assert.equal(container.querySelector(".active").getAttribute("aria-current"), "true");
  assert.equal(calls.length, 0, "display changes do not fetch lyrics or change playback");
  clock.current = 42;
  visuals.updateLyrics();
  assert.deepEqual([...container.children].filter((row) => !row.hidden).map((row) => row.textContent),
    ["Line number 3", "Line number 4"]);
});

test("floating karaoke progresses within the current line using the shared clock, lead and offset", (t) => {
  const { lyrics, visuals, clock, el, calls } = setup(t);
  clock.current = 16;
  lyrics({ status: "ok", synced: true, lines: displayLines, lead: 1, offset: 2,
    options: { view: "karaoke", size: "m", align: "center" } });
  const container = el("mini-lyrics");
  assert.equal(container.dataset.view, "karaoke");
  let active = container.querySelector(".active");
  assert.equal(active.textContent, "Line number 1");
  assert.equal(active.querySelector(".k-done").textContent.length, Math.round(.5 * active.textContent.length));
  const first = active.querySelector(".k-done").textContent.length;
  clock.current = 19;
  visuals.updateLyrics();
  assert.ok(active.querySelector(".k-done").textContent.length > first);
  active.click();
  assert.deepEqual(calls.at(-1), ["seek", 12], "seeking still uses the latest sync offset");
  clock.current = 23;
  visuals.updateLyrics();
  active = container.querySelector(".active");
  assert.equal(active.textContent, "Line number 2");
  assert.equal(container.children[1].querySelector(".k-done"), null);
  lyrics({ options: { view: "scroll", size: "s", align: "left" } });
  assert.equal(container.querySelector(".k-done"), null);
  assert.equal([...container.children].filter((row) => !row.hidden).length, 5);
});

test("focus/karaoke keep plain lyrics and status messages readable and catch up after being hidden", (t) => {
  const { lyrics, visuals, el, clock } = setup(t);
  const container = el("mini-lyrics");
  lyrics({ status: "ok", synced: false, lines: displayLines,
    options: { view: "karaoke", size: "l", align: "center" } });
  assert.equal(container.dataset.view, "scroll", "untimed lyrics are never fake karaoke");
  assert.equal(container.querySelectorAll("p").length, 5);
  assert.equal(el("mini-lyrics-tag").textContent, "PLAIN");
  lyrics({ status: "error" });
  assert.match(container.textContent, /unavailable/);
  visuals.setLyricsVisible(false);
  clock.current = 32;
  lyrics({ status: "ok", synced: true, lead: 0, offset: 0,
    options: { view: "focus", size: "s", align: "left" } });
  visuals.setLyricsVisible(true);
  assert.equal(container.dataset.view, "focus");
  assert.equal(container.querySelector(".active").textContent, "Line number 3");
});

test("floating synced lyrics auto-center within their own viewport regardless of the panel's offset", (t) => {
  const { visuals, lyrics, el, clock } = setup(t);
  clock.current = 25;
  lyrics({ status: "ok", synced: true, lines: displayLines, lead: 0, offset: 0 });
  const container = el("mini-lyrics");
  Object.defineProperty(container, "clientHeight", { value: 100 });
  Object.defineProperty(container, "offsetTop", { value: 450 });
  [...container.children].forEach((row, i) => {
    Object.defineProperty(row, "offsetTop", { value: i * 100 });
    Object.defineProperty(row, "offsetHeight", { value: 20 });
  });
  visuals.updateLyrics();
  assert.equal(container.scrollTop, 160, "row offset is relative to the positioned lyrics container, not the outer panel");
  assert.equal(container.querySelector(".active").textContent, "Line number 2");
  clock.current = 35;
  visuals.updateLyrics();
  assert.equal(container.scrollTop, 260);
  assert.equal(container.querySelector('[aria-current="true"]').textContent, "Line number 3");
});

test("manual interaction briefly pauses auto-follow, but a focused lyric never disables it permanently", (t) => {
  const { w, visuals, lyrics, el, clock } = setup(t);
  let now = 10000;
  w.Date.now = () => now;
  clock.current = 15;
  lyrics({ status: "ok", synced: true, lines: displayLines, lead: 0, offset: 0 });
  const container = el("mini-lyrics");
  Object.defineProperty(container, "clientHeight", { value: 100 });
  [...container.children].forEach((row, i) => {
    Object.defineProperty(row, "offsetTop", { value: i * 100 });
    Object.defineProperty(row, "offsetHeight", { value: 20 });
  });
  visuals.updateLyrics();
  assert.equal(container.scrollTop, 60);
  container.children[1].focus();
  container.dispatchEvent(new w.Event("pointerdown", { bubbles: true }));
  clock.current = 25;
  now += 4999;
  visuals.updateLyrics();
  assert.equal(container.scrollTop, 60, "manual browsing has a bounded grace period");
  assert.equal(container.querySelector(".active").textContent, "Line number 2", "highlighting never pauses");
  now += 2;
  visuals.updateLyrics();
  assert.equal(w.document.activeElement, container.children[1]);
  assert.equal(container.scrollTop, 160, "automatic following resumes even though an old lyric retains focus");
});

test("portrait/landscape layout validates and saves independently of lyrics visibility and art", (t) => {
  for (const layout of [undefined, "invalid", "landscape", "portrait"]) {
    const { w, visuals, el } = setup(t, { prefs: { art: "square", lyrics: false, layout } });
    const expected = layout === "landscape" ? "landscape" : "portrait";
    assert.equal(visuals.getLayout(), expected);
    assert.equal(el("mini-layout").value, expected);
    assert.equal(el("pip-layout").value, expected);
    visuals.setLayout("landscape");
    assert.equal(el("mini-player").dataset.layout, "landscape");
    assert.equal(visuals.getMode(), "square");
    assert.equal(visuals.getLyricsVisible(), false);
    const saved = JSON.parse(w.localStorage.getItem("spotibai:mini-player"));
    const reopened = setup(t, { prefs: saved });
    assert.equal(reopened.visuals.getLayout(), "landscape");
    visuals.setLayout("bad-layout");
    assert.equal(visuals.getLayout(), "landscape");
  }
});

test('desktop artwork mirrors main source upgrades/fallbacks for the same track without separate cover lookup', async t => {
  const {w,App,visuals,el}=setup(t);
  const main=el('np-art');main.dataset.trackId=App.state.queue[0].id;main.hidden=false;
  main.src='https://i.ytimg.com/vi/UqyT8IEBkvY/hqdefault.jpg';
  await new Promise(setImmediate);
  assert.equal(el('mini-art').src,main.src);assert.equal(el('mini-art').hidden,false);
  main.src='https://cover.example/new-album.jpg';await new Promise(setImmediate);
  assert.equal(el('mini-art').src,main.src);
  main.src='https://i.ytimg.com/vi/UqyT8IEBkvY/hqdefault.jpg';await new Promise(setImmediate);
  assert.equal(el('mini-art').src,main.src,'official-cover error fallback propagates');
  main.hidden=true;await new Promise(setImmediate);assert.equal(el('mini-art').hidden,true);
  main.removeAttribute('src');await new Promise(setImmediate);assert.equal(el('mini-art').hasAttribute('src'),false);
});

test('adopted desktop floating artwork follows rapid skips, late same-track changes, empty queue and restoration',async t=>{
  const {w,App,visuals,el}=setup(t);
  const frame=w.document.createElement('iframe');w.document.body.append(frame);const doc=frame.contentDocument;
  doc.body.append(doc.adoptNode(el('mini-player')));w.SB.pip.getDocument=()=>doc;
  const main=el('np-art');
  function mainSource(index){main.dataset.trackId=App.state.queue[index].id;main.hidden=false;main.src=`https://cover.example/song-${index}.jpg`;}
  mainSource(0);visuals.renderPlayer();assert.equal(doc.getElementById('mini-art').src,main.src);
  App.state.currentIndex=1;visuals.renderPlayer();assert.equal(doc.getElementById('mini-art').hidden,true,'never show the previous track while main catches up');
  mainSource(1);await new Promise(setImmediate);assert.equal(doc.getElementById('mini-art').src,main.src);
  App.state.currentIndex=2;mainSource(2);visuals.renderPlayer();
  main.src='https://cover.example/late-upgrade-2.jpg';await new Promise(setImmediate);
  assert.equal(doc.getElementById('mini-art').src,main.src);assert.equal(doc.getElementById('mini-art').dataset.trackId,App.state.queue[2].id);
  w.document.body.append(w.document.adoptNode(doc.getElementById('mini-player')));w.SB.pip.getDocument=()=>null;
  visuals.renderPlayer();assert.equal(el('mini-art').src,main.src);
  App.state.queue=[];visuals.renderPlayer();assert.equal(el('mini-art').hasAttribute('src'),false);assert.equal(el('mini-art').hidden,true);
});
