const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const core = require("../js/player-core.js");
const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
const source = fs.readFileSync(path.join(__dirname, "../js/playlists.js"), "utf8");
const KEY = "spotibai:playlists";
const track = { id: "UqyT8IEBkvY", title: "First song", artist: "Singer" };
const other = { id: "OPf0YbXqDm0", title: "Second song", artist: "Other" };
function setup(t, raw, options = {}) {
  const dom = new JSDOM(html, { url: "https://spotibai.test/", runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const w = dom.window;
  if (raw !== undefined) w.localStorage.setItem(KEY, raw);
  w.PlayerCore = core;
  w.SB = {};
  const timers = new Map();
  let timerId = 0;
  w.setInterval = (fn) => { timers.set(++timerId, fn); return timerId; };
  w.clearInterval = (id) => timers.delete(id);
  const motion = { matches: !!options.reduced, addEventListener(type, fn) { this.changed = fn; } };
  w.matchMedia = () => motion;
  const played = [], flashes = [];
  const App = { state: { view: "library", queue: [] }, displayCase: s => String(s || ""), flash: s => flashes.push(s), playSavedPlaylist: (...args) => played.push(args) };
  vm.runInContext(source, dom.getInternalVMContext());
  const playlists = w.SB.playlists;
  App.showView = name => {
    App.state.view = name;
    if (name.startsWith("playlist:")) playlists.renderDetail(name.slice(9));
    for (const view of w.document.querySelectorAll('.view')) view.inert = view.id !== (name.startsWith("playlist:") ? "view-playlist" : `view-${name}`);
  };
  playlists.init(App);
  const el = id => w.document.getElementById(id);
  const click = text => {
    const button = [...w.document.querySelectorAll("#playlist-body button, #view-playlist button")].find(b => b.textContent === text || b.getAttribute("aria-label") === text);
    assert.ok(button, `button exists: ${text}`); button.click();
  };
  function create(name, song) {
    if (song) playlists.openPicker(song); else el("playlist-create").click();
    el("playlist-name").value = name;
    el("playlist-name").form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  }
  const open = id => w.document.querySelector(`.playlist-card[data-playlist-id="${id}"]`).click();
  return { w, playlists, el, click, create, open, played, flashes, timers, motion, App, tick: () => [...timers.values()].forEach(fn => fn()) };
}

test("create empty or song-seeded playlists, persist snapshots and restore on reload", t => {
  const { w, playlists, create, el } = setup(t);
  create("  Road trip  ", track);
  create("Chill");
  assert.equal(playlists.getAll()[0].name, "Road trip");
  assert.equal(playlists.getAll()[0].tracks[0].id, track.id);
  assert.equal(playlists.getAll()[1].tracks.length, 0);
  assert.equal(el("playlist-list").querySelectorAll("button").length, 2);
  const reloaded = setup(t, w.localStorage.getItem(KEY));
  assert.equal(JSON.stringify(reloaded.playlists.getAll()), JSON.stringify(playlists.getAll()));
  const snapshot = playlists.getAll(); snapshot[0].name = "mutated";
  assert.equal(playlists.getAll()[0].name, "Road trip");
});

test("picker lists existing playlists, adds without replacing songs and disables duplicates", t => {
  const { playlists, create, el, w } = setup(t);
  create("Favorites", track);
  const id = playlists.getAll()[0].id;
  playlists.openPicker(other);
  const choice = el("playlist-body").querySelector(`[data-playlist-id="${id}"]`);
  choice.click();
  assert.equal(playlists.getAll()[0].tracks.length, 2);
  assert.equal(el("playlist-dialog").open, false);
  playlists.openPicker(other);
  const duplicate = el("playlist-body").querySelector(`[data-playlist-id="${id}"]`);
  assert.equal(duplicate.disabled, true);
  duplicate.click();
  assert.equal(playlists.getAll()[0].tracks.length, 2);
  assert.ok(w.localStorage.getItem(KEY));
});

test("song options can create a playlist directly and never call the queue remove callback on add", t => {
  const { playlists, click, el, w } = setup(t);
  let removed = false;
  playlists.openSong(track, { remove: () => { removed = true; } });
  click("Add to playlist");
  el("playlist-name").value = "New from song";
  el("playlist-name").form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  assert.equal(playlists.getAll()[0].tracks[0].id, track.id);
  assert.equal(removed, false);
  playlists.openSong(track, { remove: () => { removed = true; } });
  click("Remove from tracks");
  assert.equal(removed, true);
  assert.equal(el("playlist-dialog").open, false);
});

test("blank/duplicate names report errors; malicious names and song labels stay plain text", t => {
  const { playlists, create, el } = setup(t);
  create("  ", track);
  assert.match(el("playlist-status").textContent, /Enter/);
  assert.equal(playlists.getAll().length, 0);
  create("Favorites");
  create("FAVORITES", track);
  assert.match(el("playlist-status").textContent, /already exists/);
  assert.equal(playlists.getAll().length, 1);
  create('<img src=x onerror="alert(1)">', { ...track, title: "<script>bad</script>" });
  assert.equal(el("playlist-list").querySelector("strong img"), null);
  assert.equal(el("playlist-list").querySelector("script"), null);
  assert.equal(playlists.getAll().length, 2);
});

test("playlist song removal confirms, supports cancel, and leaves other playlists intact", t => {
  const { playlists, create, open, click } = setup(t);
  create("First", track); create("Second", track);
  const [first, second] = playlists.getAll();
  playlists.openSong(track, { playlistId: first.id });
  click("Remove from this playlist"); click("Cancel");
  assert.equal(playlists.getAll()[0].tracks.length, 1);
  playlists.openSong(track, { playlistId: first.id });
  click("Remove from this playlist"); click("Remove");
  assert.equal(playlists.getAll()[0].tracks.length, 0);
  assert.equal(playlists.getAll()[1].tracks.length, 1);
  open(second.id); click("Delete playlist"); click("Cancel");
  assert.equal(playlists.getAll().length, 2);
  click("Delete playlist"); click("Remove");
  assert.equal(playlists.getAll().length, 1);
});

test("storage write failures show an error and never pretend a playlist was saved", t => {
  const { w, playlists, create, el } = setup(t);
  const original = w.Storage.prototype.setItem;
  w.Storage.prototype.setItem = () => { throw new Error("quota exceeded"); };
  create("Unsaved", track);
  assert.equal(playlists.getAll().length, 0);
  assert.equal(el("playlist-dialog").open, true);
  assert.match(el("playlist-status").textContent, /Could not save/);
  w.Storage.prototype.setItem = original;
});

test("malformed storage is safe; restore validates ids, duplicate tracks and version", t => {
  for (const raw of ["{", "null", JSON.stringify({ v: 99, playlists: [] })]) {
    assert.equal(setup(t, raw).playlists.getAll().length, 0);
  }
  const raw = JSON.stringify({ v: 1, playlists: [null, { id: "bad id", name: "Bad", tracks: [] }, { id: "valid", name: "Good", tracks: [track, track, { id: "bad" }, other] }, { id: "valid", name: "duplicate", tracks: [] }] });
  const { playlists } = setup(t, raw);
  assert.equal(playlists.getAll().length, 1);
  assert.equal(playlists.getAll()[0].tracks.length, 2);
});

test("Escape closes the chooser and restores focus without modifying playlists", t => {
  const { w, el, playlists } = setup(t);
  el("playlist-create").focus();
  playlists.openPicker(track);
  el("playlist-dialog").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(el("playlist-dialog").open, false);
  assert.equal(w.document.activeElement, el("playlist-create"));
  assert.equal(playlists.getAll().length, 0);
});

test("500-song and 100-playlist limits are enforced without changing stored data", t => {
  const many = Array.from({ length: 500 }, (_, i) => ({ id: `a${String(i).padStart(10, "0")}`, title: "Song", artist: "Artist" }));
  const { playlists, el } = setup(t, JSON.stringify({ v: 1, playlists: [{ id: "full", name: "Full", tracks: many }] }));
  playlists.openPicker(track);
  el("playlist-body").querySelector('[data-playlist-id="full"]').click();
  assert.match(el("playlist-status").textContent, /500/);
  assert.equal(playlists.getAll()[0].tracks.length, 500);
  const full = setup(t, JSON.stringify({ v: 1, playlists: Array.from({ length: 100 }, (_, i) => ({ id: `pl-${i}`, name: `List ${i}`, tracks: [] })) }));
  full.create("One more", track);
  assert.match(full.el("playlist-status").textContent, /100/);
  assert.equal(full.playlists.getAll().length, 100);
});

test("playlist cards rotate all saved covers with bounded image layers and a single timer without pause buttons", t => {
  const { w, create, playlists, el, tick, timers } = setup(t);
  create("Covers", track);
  const id = playlists.getAll()[0].id;
  playlists.openPicker(other);
  el("playlist-body").querySelector(`[data-playlist-id="${id}"]`).click();
  const third = { id: "fJ9rUzIMcZQ", title: "Third song", artist: "Singer" };
  playlists.openPicker(third);
  el("playlist-body").querySelector(`[data-playlist-id="${id}"]`).click();
  assert.equal(timers.size, 1);
  const stage = el("playlist-list").querySelector(".playlist-artwork");
  assert.equal(stage.querySelector("img").dataset.trackId, track.id);
  for (const expected of [other.id, third.id, track.id]) {
    tick();
    const next = stage.querySelector("img:not(.is-current)");
    assert.equal(next.dataset.trackId, expected);
    assert.equal(stage.querySelectorAll("img").length, 2);
    next.dispatchEvent(new w.Event("load"));
    assert.equal(stage.querySelector("img.is-current").dataset.trackId, expected);
  }
  assert.equal(el("playlist-motion"), null);
  assert.equal(el("playlist-dialog-motion"), null);
  assert.equal(timers.size, 1);
});

test("saved playlist detail has separate full title/artist, each song thumbnail, and a fading header", t => {
  const { create, playlists, open, el, click } = setup(t);
  create("Artwork playlist", track);
  open(playlists.getAll()[0].id);
  assert.equal(el("playlist-dialog").open, false);
  assert.equal(el("playlist-page-title").textContent, "Artwork playlist");
  assert.equal(el("playlist-page-art").querySelector("img").dataset.trackId, track.id);
  const row = el("playlist-page-tracks").querySelector(".playlist-track");
  assert.equal(row.querySelector(".playlist-song-title").textContent, track.title);
  assert.equal(row.querySelector(".playlist-song-artist").textContent, track.artist);
  assert.equal(row.querySelector("img").dataset.trackId, track.id);
  click("Delete playlist");
  assert.equal(el("playlist-dialog").open, true, "only the confirmation uses a modal");
  assert.equal(el("playlist-page-art").children.length, 1, "page retains its banner behind the confirmation");
});

test("cover rotation respects reduced motion, hidden tabs, off-route cards and stale image callbacks", t => {
  const raw = JSON.stringify({ v: 1, playlists: [{ id: "covers", name: "Covers", tracks: [track, other] }] });
  const reduced = setup(t, raw, { reduced: true });
  assert.equal(reduced.timers.size, 0);
  const { w, el, tick, timers, App, motion } = setup(t, raw);
  const stage = el("playlist-list").querySelector(".playlist-artwork");
  App.state.view = "home"; tick();
  assert.equal(stage.querySelectorAll("img").length, 1);
  App.state.view = "library"; tick();
  const next = stage.querySelector("img:not(.is-current)");
  const late = next.onload;
  motion.matches = true; motion.changed(); late();
  assert.equal(timers.size, 0);
  assert.equal(stage.querySelector("img.is-current").dataset.trackId, track.id);
  motion.matches = false; motion.changed();
  assert.equal(timers.size, 1);
  Object.defineProperty(w.document, "hidden", { configurable: true, value: true });
  w.document.dispatchEvent(new w.Event("visibilitychange"));
  assert.equal(timers.size, 0);
  Object.defineProperty(w.document, "hidden", { configurable: true, value: false });
  w.document.dispatchEvent(new w.Event("visibilitychange"));
  assert.equal(timers.size, 1);
});

test("official playlist artwork falls back once to video thumbnail then to a safe placeholder", t => {
  const { w, playlists, el, create } = setup(t);
  w.SB.art = { officialArtFor: () => "https://example.test/cover.jpg", youtubeThumb: () => "https://example.test/thumb.jpg" };
  create("Fallback", track);
  const img = el("playlist-list").querySelector("img");
  assert.equal(img.src, "https://example.test/cover.jpg");
  img.dispatchEvent(new w.Event("error"));
  assert.equal(img.src, "https://example.test/thumb.jpg");
  img.dispatchEvent(new w.Event("error"));
  assert.equal(img.hidden, true);
  assert.equal(playlists.getAll()[0].tracks[0].id, track.id);
});

test("bulk picker adds missing songs in selection order, skips duplicates and preserves existing metadata", t => {
  const { playlists, create, el, flashes } = setup(t);
  create("Mix", track);
  const id = playlists.getAll()[0].id;
  const third = { id: "fJ9rUzIMcZQ", title: "Third", artist: "Singer" };
  playlists.openPicker([other, { ...track, title: "Changed" }, other, third]);
  assert.match(el("playlist-description").textContent, /3 songs selected/);
  el("playlist-body").querySelector(`[data-playlist-id="${id}"]`).click();
  const saved = playlists.getAll()[0].tracks;
  assert.deepEqual(Array.from(saved, t => t.id), [track.id, other.id, third.id]);
  assert.equal(saved[0].title, track.title);
  assert.match(flashes.at(-1), /ADDED 2 songs/);
  playlists.openPicker([track, other, third]);
  const choice = el("playlist-body").querySelector(`[data-playlist-id="${id}"]`);
  assert.equal(choice.disabled, true);
  assert.match(choice.textContent, /Already added/);
});

test("bulk creation uses an immutable snapshot, persists all chosen songs and supports reload", t => {
  const { w, playlists, el } = setup(t);
  const tracks = [{ ...other }, { ...track }];
  playlists.openPicker(tracks);
  tracks[0].title = "Changed after opening"; tracks.pop();
  assert.match(el("playlist-name").form.querySelector("button").textContent, /Create & add 2 songs/);
  el("playlist-name").value = "Bulk mix";
  el("playlist-name").form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  const saved = playlists.getAll()[0];
  assert.deepEqual(Array.from(saved.tracks, t => t.id), [other.id, track.id]);
  assert.equal(saved.tracks[0].title, other.title);
  const restored = setup(t, w.localStorage.getItem(KEY));
  assert.equal(JSON.stringify(restored.playlists.getAll()), JSON.stringify(playlists.getAll()));
});

test("bulk capacity is atomic, counts only new songs, and can fall back to a new playlist", t => {
  const many = Array.from({ length: 499 }, (_, i) => ({ id: `a${String(i).padStart(10, "0")}`, title: "Song", artist: "Artist" }));
  const { w, playlists, el } = setup(t, JSON.stringify({ v: 1, playlists: [{ id: "near-full", name: "Near full", tracks: many }] }));
  const before = w.localStorage.getItem(KEY);
  playlists.openPicker([track, other]);
  el("playlist-body").querySelector('[data-playlist-id="near-full"]').click();
  assert.match(el("playlist-status").textContent, /500-song limit/);
  assert.equal(w.localStorage.getItem(KEY), before);
  assert.equal(playlists.getAll()[0].tracks.length, 499);
  el("playlist-name").value = "New destination";
  el("playlist-name").form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  assert.equal(playlists.getAll()[1].tracks.length, 2);
  playlists.openPicker([many[0], track]);
  el("playlist-body").querySelector('[data-playlist-id="near-full"]').click();
  assert.equal(playlists.getAll()[0].tracks.length, 500, "existing songs do not consume extra capacity");
});

test("bulk storage errors keep chooser open without partial edits or success messages", t => {
  const { w, playlists, create, el, flashes } = setup(t);
  create("Existing", track);
  const before = JSON.stringify(playlists.getAll()), count = flashes.length;
  const original = w.Storage.prototype.setItem;
  w.Storage.prototype.setItem = () => { throw new Error("quota exceeded"); };
  playlists.openPicker([track, other]);
  el("playlist-body").querySelector('[data-playlist-id]').click();
  assert.equal(JSON.stringify(playlists.getAll()), before);
  assert.equal(flashes.length, count);
  assert.equal(el("playlist-dialog").open, true);
  assert.match(el("playlist-status").textContent, /Could not save/);
  el("playlist-name").value = "Unsaved bulk";
  el("playlist-name").form.dispatchEvent(new w.Event("submit", { cancelable: true }));
  assert.equal(JSON.stringify(playlists.getAll()), before);
  w.Storage.prototype.setItem = original;
});

test("empty/invalid batch does not open picker and cancelling a batch does not save", t => {
  const { w, playlists, el } = setup(t);
  playlists.openPicker([]); playlists.openPicker([null, { id: "bad" }]);
  assert.equal(el("playlist-dialog").open, false);
  playlists.openPicker([track, other]);
  el("playlist-dialog").dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(playlists.getAll().length, 0);
  assert.equal(el("playlist-dialog").open, false);
});

test('empty playlist detail disables transport, keeps delete available and shows a useful empty state', t => {
  const {create,playlists,open,el}=setup(t);create('Empty');open(playlists.getAll()[0].id);
  assert.equal(el('playlist-dialog').open,false);assert.equal(el('playlist-page-play').disabled,true);
  assert.equal(el('playlist-page-shuffle').disabled,true);assert.equal(el('playlist-page-delete').disabled,false);
  assert.match(el('playlist-page-tracks').textContent,/empty/);assert.equal(el('playlist-page-art').children.length,0);
});

test('edits from the picker refresh an already-open playlist page without reopening the detail modal',t=>{
  const {create,playlists,open,el}=setup(t);create('Refresh',track);const id=playlists.getAll()[0].id;open(id);
  playlists.openPicker(other);el('playlist-body').querySelector(`[data-playlist-id="${id}"]`).click();
  assert.equal(el('playlist-page-tracks').children.length,2);assert.match(el('playlist-page-description').textContent,/2 songs/);
  assert.equal(el('playlist-dialog').open,false);
});
