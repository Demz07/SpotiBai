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
function setup(t, entries, savedOffsets, savedOptions) {
  const dom = new JSDOM(html, {
    url: "https://spotibai.test/",
    runScripts: "outside-only",
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  if (savedOffsets !== undefined)
    w.localStorage.setItem("spotibai:lyrics-offsets", savedOffsets);
  if (savedOptions !== undefined)
    w.localStorage.setItem("spotibai:lyrics-opts", savedOptions);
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

test("tap-to-sync saves immediately and restores in a fresh app session", async (t) => {
  const first = setup(t, [song()]);
  await first.lyrics.refreshForCurrent(true);
  first.clock.current = 9.4;
  first.el("lyr-tapsync").click();
  first.el("lyr-lines").children[1].click();
  assert.equal(first.lyrics.snapshot().offset, 4);
  const saved = first.w.localStorage.getItem("spotibai:lyrics-offsets");
  assert.equal(
    JSON.parse(saved).dQw4w9WgXcQ,
    4,
    "saved before any unload event or delayed timer",
  );
  assert.match(first.el("lyr-save-status").textContent, /Sync saved/);

  // A new DOM/module instance models reopening with the same retained site data.
  const reopened = setup(t, [song()], saved);
  await reopened.lyrics.refreshForCurrent(true);
  assert.equal(reopened.lyrics.snapshot().offset, 4);
  assert.equal(reopened.el("lyr-offset").textContent, "+4.0s");
  assert.match(
    reopened.el("lyr-save-status").textContent,
    /restored automatically/,
  );
  reopened.clock.current = 5.1;
  reopened.lyrics.updateHighlight();
  assert.equal(
    reopened.el("lyr-lines").querySelector(".active").textContent,
    "Right words",
  );
});

test("sync offsets remain separate per video and resetting to zero survives reopening", async (t) => {
  const first = setup(t, [song()]);
  await first.lyrics.refreshForCurrent(true);
  first.el("lyr-later").click();
  first.App.state.queue[0].id = "UqyT8IEBkvY";
  await first.lyrics.refreshForCurrent(true);
  assert.equal(first.lyrics.snapshot().offset, 0);
  first.el("lyr-earlier").click();
  const saved = first.w.localStorage.getItem("spotibai:lyrics-offsets");
  assert.deepEqual(JSON.parse(saved), { dQw4w9WgXcQ: 0.5, UqyT8IEBkvY: -0.5 });

  const reopened = setup(t, [song()], saved);
  await reopened.lyrics.refreshForCurrent(true);
  assert.equal(reopened.lyrics.snapshot().offset, 0.5);
  reopened.el("lyr-earlier").click();
  const reset = reopened.w.localStorage.getItem("spotibai:lyrics-offsets");
  assert.deepEqual(JSON.parse(reset), { UqyT8IEBkvY: -0.5 });
  const again = setup(t, [song()], reset);
  await again.lyrics.refreshForCurrent(true);
  assert.equal(again.lyrics.snapshot().offset, 0);
  again.App.state.queue[0].id = "UqyT8IEBkvY";
  await again.lyrics.refreshForCurrent(true);
  assert.equal(again.lyrics.snapshot().offset, -0.5);
});

test("storage failures warn instead of claiming sync was saved, and successful retry clears the warning", async (t) => {
  const { w, lyrics, el } = setup(t, [song()]);
  await lyrics.refreshForCurrent(true);
  const prototype = Object.getPrototypeOf(w.localStorage);
  const setItem = prototype.setItem;
  prototype.setItem = () => {
    throw new Error("quota exceeded or storage blocked");
  };
  el("lyr-later").click();
  assert.equal(
    lyrics.snapshot().offset,
    0.5,
    "timing still works for this session",
  );
  assert.equal(w.localStorage.getItem("spotibai:lyrics-offsets"), null);
  assert.equal(el("lyr-save-status").hidden, false);
  assert.equal(el("lyr-save-status").classList.contains("save-error"), true);
  assert.match(el("lyr-save-status").textContent, /Could not save/);
  prototype.setItem = setItem;
  el("lyr-later").click();
  assert.equal(
    JSON.parse(w.localStorage.getItem("spotibai:lyrics-offsets")).dQw4w9WgXcQ,
    1,
  );
  assert.equal(el("lyr-save-status").classList.contains("save-error"), false);
  assert.match(el("lyr-save-status").textContent, /Sync saved/);
});


test("lyrics snapshot shares restored display settings and live changes without exposing mutable options", (t) => {
  const saved = JSON.stringify({ view: "karaoke", size: "s", align: "center" });
  const { w, lyrics } = setup(t, [], undefined, saved);
  assert.equal(lyrics.snapshot().options.view, "karaoke");
  assert.equal(lyrics.snapshot().options.size, "s");
  assert.equal(lyrics.snapshot().options.align, "center");
  const copy = lyrics.snapshot().options;
  copy.view = "focus";
  assert.equal(lyrics.snapshot().options.view, "karaoke");
  let redraws = 0;
  w.SB.visuals.updateLyrics = () => redraws++;
  w.document.querySelector('#lyr-opts-rows button[data-key="view"][data-val="focus"]').click();
  assert.equal(lyrics.snapshot().options.view, "focus");
  assert.equal(redraws, 1, "an open floating window is notified immediately");
  const reopened = setup(t, [], undefined, w.localStorage.getItem("spotibai:lyrics-opts"));
  assert.equal(reopened.lyrics.snapshot().options.view, "focus");
  assert.equal(reopened.lyrics.snapshot().options.size, "s");
  assert.equal(reopened.lyrics.snapshot().options.align, "center");
});

test("lyrics header separates full track identity from timing tools and keeps artwork/options functional", async (t) => {
  const { w, App, lyrics, el } = setup(t, [song()]);
  w.SB.art.youtubeThumb = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  await lyrics.refreshForCurrent(true);
  assert.equal(el("lyr-title").textContent, "Song");
  assert.equal(el("lyr-artist").textContent, "Singer");
  assert.equal(el("lyr-art").hidden, false);
  assert.ok(el("lyr-art").src.includes(App.state.queue[0].id));
  const head = el("lyr-title").closest(".lyr-head");
  assert.equal(head.children[0].className, "lyr-song-block");
  assert.equal(head.children[1].className, "lyr-tools");
  assert.equal(head.children[1].getAttribute("aria-label"), "Lyrics sync and display controls");
  el("lyr-later").click();
  assert.notEqual(el("lyr-offset").textContent, "0.0s");
  el("lyr-opts-btn").click();
  assert.equal(el("lyr-opts").hidden, false);
  el("lyr-opts-done").click();
  assert.equal(el("lyr-opts").hidden, true);
  const css = fs.readFileSync(path.join(__dirname, "../css/styles.css"), "utf8");
  assert.match(css, /\.lyr-head \{[^}]*flex-direction: column;[^}]*align-items: stretch;[^}]*flex: none;/);
  for (const cls of ["lyr-title", "lyr-artist"]) {
    assert.ok(css.match(new RegExp(`\\.${cls} \\{[^}]*white-space: normal;[^}]*overflow-wrap: anywhere;`)));
  }
});
