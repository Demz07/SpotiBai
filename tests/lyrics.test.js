const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const core = require("../js/player-core.js");
const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
const source = fs.readFileSync(path.join(__dirname, "../js/lyrics.js"), "utf8");
const song = (extra = {}) => ({
  id: 1,
  trackName: "Song",
  artistName: "Singer",
  duration: 180,
  syncedLyrics: "[00:01.00]Right words\n[00:05.00]Next words",
  ...extra,
});
function setup(t, entries) {
  const dom = new JSDOM(html, {
    url: "https://spotibai.test/",
    runScripts: "outside-only",
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  w.matchMedia = () => ({ matches: true });
  w.HTMLElement.prototype.scrollTo = function ({ top }) {
    this.scrollTop = top;
  };
  w.PlayerCore = core;
  w.SB = {
    visuals: { isOpen: () => false, updateLyrics() {} },
    art: {
      applyImages() {},
      officialArtFor: () => null,
      youtubeThumb: () => "",
    },
  };
  const clock = { current: 0, duration: 180 };
  const App = {
    state: {
      queue: [{ id: "dQw4w9WgXcQ", title: "Song", artist: "Singer" }],
      currentIndex: 0,
    },
    isLyricsViewVisible: () => true,
    times: () => clock,
    displayCase: (s) => s,
    seekToSeconds: (sec) => {
      clock.current = sec;
    },
    flash() {},
  };
  w.fetch = async () => ({ ok: true, status: 200, json: async () => entries });
  vm.runInContext(source, dom.getInternalVMContext());
  w.SB.lyrics.init(App);
  return {
    w,
    clock,
    App,
    lyrics: w.SB.lyrics,
    el: (id) => w.document.getElementById(id),
  };
}

test("lyrics service never falls back to another artist or unrelated title", async (t) => {
  const { lyrics } = setup(t, [
    song({ artistName: "Other Singer" }),
    song({ trackName: "Wrong song" }),
  ]);
  await lyrics.refreshForCurrent(true);
  assert.equal(lyrics.snapshot().status, "notfound");
  assert.equal(lyrics.snapshot().lines.length, 0);
});

test("prefetched timing is reselected or cleared once the real video duration is known", async (t) => {
  const { w, clock, lyrics } = setup(t, [
    song({ id: 1, duration: 320, syncedLyrics: "[00:01]Far cut" }),
    song({ id: 2, duration: 180, syncedLyrics: "[00:01]Near cut" }),
  ]);
  clock.duration = 0;
  await lyrics.refreshForCurrent(true);
  assert.equal(lyrics.snapshot().lines[0].text, "Far cut");
  clock.duration = 180;
  lyrics.updateHighlight();
  assert.equal(lyrics.snapshot().lines[0].text, "Near cut");
  w.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => [song({ duration: 320 })],
  });
  clock.duration = 0;
  await lyrics.refreshForCurrent(true);
  clock.duration = 180;
  lyrics.updateHighlight();
  assert.equal(lyrics.snapshot().status, "notfound");
  assert.equal(lyrics.snapshot().synced, false);
  assert.equal(lyrics.snapshot().lines.length, 0);
});

test("LRC offsets, live playback clock, manual sync and click-to-seek agree", async (t) => {
  const { lyrics, clock, el } = setup(t, [
    song({ syncedLyrics: "[offset:+500]\n[00:01.50]One\n[00:05.00]Two" }),
  ]);
  await lyrics.refreshForCurrent(true);
  clock.current = 4.2;
  lyrics.updateHighlight();
  assert.equal(el("lyr-lines").querySelector(".active").textContent, "One");
  clock.current = 4.31;
  lyrics.updateHighlight();
  assert.equal(el("lyr-lines").querySelector(".active").textContent, "Two");
  el("lyr-later").click();
  assert.equal(lyrics.snapshot().offset, 0.5);
  assert.equal(el("lyr-lines").querySelector(".active").textContent, "One");
  el("lyr-lines").children[1].click();
  assert.equal(clock.current, 5);
  assert.match(el("lyr-offset").textContent, /0.5s/);
});

test("plain lyrics are explicitly labelled plain, never falsely advertised as synced", async (t) => {
  const { lyrics, el } = setup(t, [
    song({ syncedLyrics: "", plainLyrics: "Plain words" }),
  ]);
  await lyrics.refreshForCurrent(true);
  assert.equal(lyrics.snapshot().status, "ok");
  assert.equal(lyrics.snapshot().synced, false);
  assert.equal(el("lyr-tag").textContent, "PLAIN");
});

test("slow lyric responses cannot replace a newly selected song", async (t) => {
  const { w, lyrics, App } = setup(t, []);
  const pending = [];
  w.fetch = () => new Promise((resolve) => pending.push(resolve));
  const old = lyrics.refreshForCurrent(true);
  App.state.queue[0] = {
    id: "UqyT8IEBkvY",
    title: "New Song",
    artist: "New Singer",
  };
  w.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => [
      song({
        trackName: "New Song",
        artistName: "New Singer",
        syncedLyrics: "[00:01]New words",
      }),
    ],
  });
  await lyrics.refreshForCurrent(true);
  for (const resolve of pending)
    resolve({ ok: true, status: 200, json: async () => [song()] });
  await old;
  assert.equal(lyrics.snapshot().trackId, "UqyT8IEBkvY");
  assert.equal(lyrics.snapshot().lines[0].text, "New words");
});
