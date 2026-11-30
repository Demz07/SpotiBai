const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const core = require("../js/player-core.js");
const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
const sources = ["visuals", "pip"].map((name) =>
  fs.readFileSync(path.join(__dirname, `../js/${name}.js`), "utf8"),
);

function setup(
  t,
  { kind = "document", width = 1440, reject, deferred, secure = true, prefs } = {},
) {
  const dom = new JSDOM(html, {
    url: "https://spotibai.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const windows = [];
  const timers = new Map();
  const calls = [];
  const drawn = [];
  const images = [];
  const drawnImages = [];
  const textPositions = [];
  const canvases = [];
  const requestedSizes = [];
  const resized = [];
  if (prefs) w.localStorage.setItem("spotibai:mini-player", JSON.stringify(prefs));
  let frames = 0;
  w.Image = class {
    constructor() { images.push(this); }
    set src(url) { this.url = url; }
    get src() { return this.url; }
    load() { this.naturalWidth = 640; this.naturalHeight = 480; this.onload?.(); }
    fail() { this.onerror?.(); }
  };
  let timerId = 0;
  const installTimers = (win) => {
    win.setInterval = (fn) => {
      const id = ++timerId;
      timers.set(id, { fn, win });
      return id;
    };
    win.clearInterval = (id) => timers.delete(id);
  };
  installTimers(w);
  w.innerWidth = width;
  Object.defineProperty(w, "isSecureContext", { value: secure });
  w.matchMedia = () => ({ matches: false, addEventListener() {} });
  w.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const clock = { current: 12, duration: 180 };
  const track = { id: "UqyT8IEBkvY", title: "Test song", artist: "Artist" };
  let snapshot = {
    key: "first",
    trackId: track.id,
    status: "ok",
    synced: true,
    offset: 0,
    lead: 0,
    lines: [
      { time: 0, text: "First lyric" },
      { time: 10, text: "Current lyric" },
      { time: 20, text: "Next lyric" },
    ],
  };
  const App = {
    state: { queue: [track], currentIndex: 0, isPlaying: true, view: "home" },
    displayCase: (s) => s,
    times: () => clock,
    togglePlay: () => calls.push("toggle"),
    nextTrack: () => calls.push("next"),
    prevTrack: () => calls.push("prev"),
    seekToSeconds: (sec) => calls.push(["seek", sec]),
  };
  w.PlayerCore = core;
  w.SB = {
    art: {
      makeImg(item) {
        const img = w.document.createElement("img");
        if (item) img.dataset.trackId = item.id;
        return img;
      },
      officialArtFor: () => "https://cover.example/original-album.jpg",
      youtubeThumb: (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    },
    lyrics: {
      snapshot: () => snapshot,
      refreshForCurrent: () => calls.push("lyrics"),
      updateHighlight: () => {},
    },
    engine: {
      play: () => calls.push("engine-play"),
      pause: () => calls.push("engine-pause"),
    },
  };
  let requested = 0;
  if (kind === "document") {
    w.documentPictureInPicture = {
      requestWindow: async (size) => {
        requestedSizes.push(size);
        ++requested;
        if (reject) throw reject;
        if (deferred) await deferred;
        const pipDom = new JSDOM(
          "<!doctype html><html><head></head><body></body></html>",
          { url: "https://spotibai.test/", pretendToBeVisual: true },
        );
        const win = pipDom.window;
        win.resizeTo = (width, height) => resized.push({ width, height });
        win.closed = false;
        installTimers(win);
        const dispose = win.close.bind(win);
        win.close = () => {
          if (win.closed) return;
          win.closed = true;
          win.dispatchEvent(new win.Event("pagehide"));
          dispose();
        };
        windows.push(win);
        return win;
      },
    };
  }
  let stopped = 0;
  let captures = 0;
  let nativeRequests = 0;
  if (["video", "webkit"].includes(kind)) {
    const ctx = new Proxy(
      {},
      {
        get(obj, key) {
          if (key in obj) return obj[key];
          if (key === "measureText")
            return (text) => ({ width: text.length * 8 });
          if (key === "fillText") return (text, x, y) => {
            drawn.push(text);
            textPositions.push({ text, x, y, font: obj.font, color: obj.fillStyle });
          };
          if (key === "drawImage") return (...args) => drawnImages.push(args);
          return () => {};
        },
      },
    );
    w.HTMLCanvasElement.prototype.getContext = function () {
      if (!canvases.includes(this)) canvases.push(this);
      return ctx;
    };
    w.HTMLCanvasElement.prototype.captureStream = () => {
      captures++;
      return {
        getTracks: () => [{ stop: () => stopped++ }],
        getVideoTracks: () => [{ requestFrame: () => frames++ }],
      };
    };
    Object.defineProperty(w.HTMLMediaElement.prototype, "paused", {
      configurable: true,
      get() {
        return this._paused !== false;
      },
    });
    w.HTMLMediaElement.prototype.play = async function () {
      this._paused = false;
      this.dispatchEvent(new w.Event("play"));
    };
    w.HTMLMediaElement.prototype.pause = function () {
      this._paused = true;
      this.dispatchEvent(new w.Event("pause"));
    };
    if (kind === "video") {
      w.document.pictureInPictureEnabled = true;
      w.HTMLVideoElement.prototype.requestPictureInPicture = async function () {
        nativeRequests++;
        if (reject) throw reject;
        w.document.pictureInPictureElement = this;
        return {};
      };
      w.document.exitPictureInPicture = async () => {
        const target = w.document.pictureInPictureElement;
        w.document.pictureInPictureElement = null;
        target.dispatchEvent(new w.Event("leavepictureinpicture"));
      };
    } else {
      w.HTMLVideoElement.prototype.webkitSetPresentationMode = function (mode) {
        nativeRequests++;
        this.webkitPresentationMode = mode;
        this.dispatchEvent(new w.Event("webkitpresentationmodechanged"));
      };
    }
  }
  for (const source of sources)
    vm.runInContext(source, dom.getInternalVMContext());
  w.SB.visuals.init(App);
  w.SB.pip.init(App);
  w.SB.visuals.renderPlayer();
  t.after(async () => {
    await w.SB.pip.close();
    for (const win of windows) win.close();
    dom.window.close();
  });
  return {
    w,
    App,
    clock,
    calls,
    drawn,
    images,
    drawnImages,
    textPositions,
    canvases,
    requestedSizes,
    resized,
    windows,
    timers,
    pip: w.SB.pip,
    el: (id) => w.document.getElementById(id),
    snapshot(value) {
      snapshot = { ...snapshot, ...value };
    },
    metrics: () => ({ requested, stopped, captures, nativeRequests, frames }),
    tick() {
      for (const timer of [...timers.values()]) timer.fn();
    },
  };
}

test("Document PiP adopts the real controls and restores their DOM and listeners", async (t) => {
  const { w, pip, el, windows, calls, timers, metrics } = setup(t);
  const original = el("mini-player");
  await pip.open();
  const win = windows[0];
  assert.equal(pip.isDocumentOpen(), true);
  assert.equal(el("mini-player"), null);
  assert.equal(win.document.getElementById("mini-player"), original);
  assert.equal(
    win.document.querySelector('link[href$="css/styles.css"]').href,
    "https://spotibai.test/css/styles.css",
  );
  win.document.getElementById("mini-play").click();
  win.document.getElementById("mini-next").click();
  assert.deepEqual(calls.slice(-2), ["toggle", "next"]);
  const square = win.document.querySelector('[data-mini-art="square"]');
  square.click();
  assert.equal(original.dataset.art, "square");
  assert.equal(square.getAttribute("aria-pressed"), "true");
  assert.equal(
    [...timers.values()][0].win,
    win,
    "background updates belong to the visible PiP window",
  );
  win.close();
  assert.equal(pip.isOpen(), false);
  assert.equal(el("mini-player"), original);
  assert.equal(
    original.hidden,
    true,
    "the shared template stays hidden outside PiP",
  );
  assert.equal(timers.size, 0);
  el("mini-prev").click();
  assert.equal(calls.at(-1), "prev");
  await pip.open();
  windows[1].document.getElementById("mini-close").click();
  assert.equal(pip.isOpen(), false);
  assert.equal(el("mini-player"), original);
  assert.equal(metrics().requested, 2);
});

test("Document PiP works at phone widths and updates lyrics when the source tab is hidden", async (t) => {
  const { w, App, pip, el, windows, clock, tick } = setup(t, { width: 390 });
  assert.equal(el("mini-player").hidden, true);
  await pip.open();
  const doc = windows[0].document;
  assert.equal(w.SB.visuals.isOpen(), true);
  Object.defineProperty(w.document, "hidden", { value: true });
  clock.current = 24;
  tick();
  assert.equal(
    doc.querySelector("#mini-lyrics .active").textContent,
    "Next lyric",
  );
  assert.equal(doc.getElementById("mini-current").textContent, "00:24");
  App.state.isPlaying = false;
  w.SB.visuals.renderPlayer();
  assert.equal(
    doc.getElementById("mini-play").getAttribute("aria-label"),
    "Play",
  );
  await pip.close();
  assert.equal(
    el("mini-player").hidden,
    true,
    "phone does not inherit a desktop-only in-page panel",
  );
});

test("permission failure leaves the in-page player usable and exposes an explanation", async (t) => {
  const { pip, el, metrics, timers } = setup(t, {
    reject: { name: "NotAllowedError" },
  });
  const original = el("mini-player");
  await pip.open();
  assert.equal(pip.isOpen(), false);
  assert.equal(el("mini-player"), original);
  assert.equal(el("pip-error").hidden, false);
  assert.match(el("pip-error").textContent, /browser blocked/);
  assert.equal(el("pip-dialog").open, true);
  assert.equal(metrics().requested, 1);
  assert.equal(timers.size, 0);
});

test("only one request opens and a cancelled pending request closes its late window", async (t) => {
  let resolve;
  const deferred = new Promise((done) => {
    resolve = done;
  });
  const { pip, windows, metrics, el } = setup(t, { deferred });
  const opening = pip.open();
  await pip.open();
  assert.equal(metrics().requested, 1);
  await pip.close();
  resolve();
  await opening;
  assert.equal(pip.isOpen(), false);
  assert.equal(windows[0].closed, true);
  assert.ok(el("mini-player"));
});

test("unsupported and insecure browsers show guidance instead of faking an external window", async (t) => {
  for (const secure of [true, false]) {
    const { pip, el } = setup(t, { kind: "none", width: 390, secure });
    el("bn-pip").click();
    assert.equal(el("pip-dialog").open, true);
    assert.equal(el("pip-start").disabled, true);
    assert.equal(pip.capabilities(), secure ? "unsupported" : "insecure");
    assert.match(
      el("pip-support").textContent,
      secure ? /does not expose/ : /HTTPS/,
    );
    await pip.open();
    assert.equal(pip.isOpen(), false);
  }
});

test("native video PiP on phone/tablet widths renders lyrics and releases all tracks", async (t) => {
  for (const width of [390, 820]) {
    const { w, pip, App, calls, drawn, tick, metrics, el, timers } = setup(t, {
      kind: "video",
      width,
    });
    assert.equal(pip.capabilities(), "video");
    await pip.open();
    const video = w.document.querySelector(".pip-video-source");
    assert.ok(video);
    assert.equal(video.muted, true, "the canvas is not a second audio player");
    assert.equal(pip.isOpen(), true);
    assert.equal(pip.isDocumentOpen(), false);
    assert.ok(drawn.includes("Test song"));
    assert.ok(drawn.includes("Current lyric"));
    video.pause();
    assert.equal(calls.at(-1), "engine-pause");
    App.state.isPlaying = false;
    await video.play();
    assert.equal(calls.at(-1), "engine-play");
    el("pip-art").value = "hidden";
    el("pip-art").dispatchEvent(new w.Event("change"));
    tick();
    assert.equal(w.SB.visuals.getMode(), "hidden");
    await pip.close();
    assert.equal(metrics().stopped, 1);
    assert.equal(w.document.querySelector(".pip-video-source"), null);
    assert.equal(timers.size, 0);
  }
});

test("video PiP request rejection cleans up capture resources and never reports success", async (t) => {
  const { pip, metrics, el, timers, w } = setup(t, {
    kind: "video",
    reject: { name: "NotSupportedError" },
  });
  await pip.open();
  assert.equal(pip.isOpen(), false);
  assert.equal(metrics().captures, 1);
  assert.equal(metrics().stopped, 1);
  assert.equal(w.document.querySelector(".pip-video-source"), null);
  assert.equal(timers.size, 0);
  assert.equal(el("pip-error").hidden, false);
});

test("WebKit presentation-mode fallback and source-tab shutdown clean up", async (t) => {
  const { w, pip, metrics, timers } = setup(t, { kind: "webkit", width: 820 });
  assert.equal(pip.capabilities(), "webkit");
  await pip.open();
  assert.equal(pip.isOpen(), true);
  assert.equal(metrics().nativeRequests, 1);
  w.dispatchEvent(new w.Event("pagehide"));
  await Promise.resolve();
  assert.equal(pip.isOpen(), false);
  assert.equal(metrics().stopped, 1);
  assert.equal(timers.size, 0);
});


test("phone/tablet native PiP draws a CORS-safe album cover immediately without waiting for background timers", async (t) => {
  for (const width of [390, 820]) {
    const { pip, images, drawnImages, metrics } = setup(t, { kind: "video", width });
    await pip.open();
    assert.equal(images[0].crossOrigin, "anonymous");
    assert.match(images[0].src, /cover\.example/);
    const before = metrics().frames;
    images[0].load();
    assert.equal(drawnImages.at(-1)[0], images[0]);
    assert.ok(metrics().frames > before, "onload explicitly publishes a new stream frame");
    assert.deepEqual(drawnImages.at(-1).slice(1, 5), [80, 0, 480, 480], "album image cropped square");
  }
});

test("CORS-blocked official cover retries only the same album image via resizer", async (t) => {
  const { w, pip, images, drawnImages } = setup(t, { kind: "video", width: 390 });
  w.SB.art.officialArtFor = () => "https://cover.example/album.jpg";
  await pip.open();
  assert.equal(images[0].src, "https://cover.example/album.jpg");
  images[0].fail();
  assert.equal(images[1].crossOrigin, "anonymous");
  assert.match(images[1].src, /^https:\/\/wsrv\.nl\//);
  assert.equal(new URL(images[1].src).searchParams.get("url"), images[0].src);
  images[1].load();
  assert.equal(images.length, 2, "no YouTube-thumbnail fallback is requested");
  assert.equal(drawnImages.at(-1)[0], images[1]);
});

test("late official artwork refreshes the same track and stale track images cannot replace it", async (t) => {
  const { w, pip, App, images, drawnImages, tick } = setup(t, { kind: "video", width: 820 });
  await pip.open();
  images[0].load();
  w.SB.art.officialArtFor = () => "https://cover.example/late.jpg";
  tick();
  assert.equal(drawnImages.at(-1)[0], images[0], "keep the previous album cover while the updated cover loads");
  const lateLoad = images[1].onload;
  App.state.queue = [{ id: "OPf0YbXqDm0", title: "Second song", artist: "Other" }];
  tick();
  const next = images.at(-1);
  next.load();
  const count = drawnImages.length;
  lateLoad();
  assert.equal(drawnImages.length, count, "stale onload cannot redraw the old track");
  assert.equal(drawnImages.at(-1)[0], next);
});

test("image failure chain is bounded and never uses unsafe no-CORS artwork", async (t) => {
  const { pip, images, drawnImages, tick, metrics } = setup(t, { kind: "video", width: 390 });
  await pip.open();
  images[0].fail();
  images[1].fail();
  for (let i = 0; i < 5; i++) tick();
  assert.equal(images.length, 2);
  assert.equal(drawnImages.length, 0, "safe placeholder remains when both sources fail");
  assert.ok(images.every((img) => img.crossOrigin === "anonymous"));
  assert.equal(pip.isOpen(), true);
  await pip.close();
  assert.equal(metrics().stopped, 1);
});

test("closing/reopening native PiP invalidates pending image callbacks", async (t) => {
  const { pip, images, drawnImages } = setup(t, { kind: "video", width: 390 });
  await pip.open();
  const staleLoad = images[0].onload;
  const staleError = images[0].onerror;
  await pip.close();
  assert.equal(images[0].onload, null);
  await pip.open();
  const current = images.at(-1);
  current.load();
  const count = drawnImages.length;
  staleLoad();
  staleError();
  assert.equal(drawnImages.length, count);
  assert.equal(drawnImages.at(-1)[0], current);
});

test("WebKit tablet PiP also renders loaded thumbnail, and lyrics-only mode hides it", async (t) => {
  const { w, pip, images, drawnImages, tick } = setup(t, { kind: "webkit", width: 820 });
  await pip.open();
  images[0].load();
  assert.equal(drawnImages.at(-1)[0], images[0]);
  w.SB.visuals.setMode("square");
  tick();
  assert.equal(drawnImages.at(-1).at(-1), 230);
  const count = drawnImages.length;
  w.SB.visuals.setMode("hidden");
  tick();
  assert.equal(drawnImages.length, count);
});

test("stalled thumbnail requests time out, fall back and clean up without retry loops", async (t) => {
  const { w, pip, images, drawnImages, tick } = setup(t, { kind: "video", width: 390 });
  const timeouts = new Map();
  const setTimeout = w.setTimeout.bind(w);
  const clearTimeout = w.clearTimeout.bind(w);
  let seq = 100000;
  w.setTimeout = (fn, ms) => {
    if (ms !== 4000) return setTimeout(fn, ms);
    timeouts.set(++seq, fn);
    return seq;
  };
  w.clearTimeout = (id) => {
    if (!timeouts.delete(id)) clearTimeout(id);
  };
  await pip.open();
  const staleLoad = images[0].onload;
  for (let i = 0; i < 2; i++) {
    const [id, expire] = [...timeouts][0];
    timeouts.delete(id);
    expire();
  }
  assert.equal(timeouts.size, 0);
  assert.equal(images.length, 2);
  staleLoad();
  tick();
  assert.equal(drawnImages.length, 0);
  assert.equal(images.length, 2);
  await pip.close();
  await pip.open();
  assert.equal(timeouts.size, 1);
  await pip.close();
  assert.equal(timeouts.size, 0, "closing PiP cancels pending timeout");
});

test("desktop floating window owns a working lyrics toggle across adoption and reopen", async (t) => {
  const { w, pip, windows, calls, clock, tick } = setup(t);
  await pip.open();
  const doc = windows[0].document;
  const toggle = doc.getElementById("mini-lyrics-toggle");
  assert.ok(toggle);
  assert.equal(w.document.getElementById("mini-lyrics-toggle"), null);
  assert.equal(toggle.getAttribute("aria-controls"), "mini-lyrics-section");
  const before = calls.length;
  toggle.click();
  assert.equal(doc.getElementById("mini-lyrics-section").hidden, true);
  assert.equal(toggle.textContent, "Show lyrics");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(w.document.getElementById("pip-lyrics").value, "hide");
  assert.equal(calls.length, before, "no independent lyric fetch, playback change or new window");
  clock.current = 25;
  tick();
  toggle.click();
  assert.equal(doc.getElementById("mini-lyrics-section").hidden, false);
  assert.equal(doc.querySelector("#mini-lyrics .active").textContent, "Next lyric");
  toggle.click();
  await pip.close();
  await pip.open();
  assert.equal(windows[1].document.getElementById("mini-lyrics-section").hidden, true);
  assert.equal(windows[1].document.getElementById("mini-lyrics-toggle").textContent, "Show lyrics");
});

test("launcher lyrics selection updates desktop PiP and native video frames consistently", async (t) => {
  for (const kind of ["document", "video", "webkit"]) {
    const { w, pip, el, windows, drawn, calls } = setup(t, { kind });
    el("bn-pip").click();
    assert.equal(el("pip-lyrics").value, "show");
    el("pip-lyrics").value = "hide";
    el("pip-lyrics").dispatchEvent(new w.Event("change"));
    await pip.open();
    if (kind === "document") {
      assert.equal(windows[0].document.getElementById("mini-lyrics-section").hidden, true);
    } else {
      assert.equal(drawn.includes("Current lyric"), false);
      assert.ok(drawn.includes("Test song"));
    }
    const before = calls.length;
    drawn.length = 0;
    el("pip-lyrics").value = "show";
    el("pip-lyrics").dispatchEvent(new w.Event("change"));
    assert.equal(calls.length, before);
    if (kind === "document") {
      assert.equal(windows[0].document.getElementById("mini-lyrics-section").hidden, false);
    } else assert.ok(drawn.includes("Current lyric"), "refresh does not wait for a timer");
    await pip.close();
    el("bn-pip").click();
    assert.equal(el("pip-lyrics").value, "show");
  }
});

test("adopted desktop floating lyrics use saved display settings and update while the source tab is hidden", async (t) => {
  const { w, pip, windows, snapshot, clock, tick } = setup(t);
  snapshot({ options: { view: "focus", size: "s", align: "center" } });
  await pip.open();
  Object.defineProperty(w.document, "hidden", { value: true });
  const lyrics = windows[0].document.getElementById("mini-lyrics");
  assert.equal(lyrics.dataset.view, "focus");
  assert.equal(lyrics.dataset.size, "s");
  assert.equal(lyrics.dataset.align, "center");
  snapshot({ options: { view: "karaoke", size: "l", align: "left" } });
  clock.current = 15;
  tick();
  assert.equal(lyrics.dataset.view, "karaoke");
  assert.equal(lyrics.dataset.size, "l");
  assert.equal(lyrics.dataset.align, "left");
  assert.ok(lyrics.querySelector(".active .k-done").textContent.length > 0);
  await pip.close();
  await pip.open();
  assert.equal(windows[1].document.getElementById("mini-lyrics").dataset.view, "karaoke");
});

test("desktop floating document hides scrollbar chrome without disabling scrolling", async (t) => {
  const { pip, windows } = setup(t);
  await pip.open();
  const doc = windows[0].document;
  const styles = [...doc.querySelectorAll("style")].map((style) => style.textContent).join("\n");
  assert.match(styles, /body \{ display: block; overflow: auto;/);
  assert.match(styles, /html, body \{ scrollbar-width: none;/);
  assert.match(styles, /body::-webkit-scrollbar \{ display: none;/);
  const css = fs.readFileSync(path.join(__dirname, "../css/styles.css"), "utf8");
  assert.match(css, /\.mini-lyrics \{[^}]*overflow-y: auto;[^}]*scrollbar-width: none;/);
  assert.match(css, /\.mini-lyrics::-webkit-scrollbar \{\s*display: none;/);
});

test("desktop PiP requests the selected orientation, has small branding and switches layout in its own document", async (t) => {
  const { w, pip, windows, requestedSizes, resized, calls, metrics, el } = setup(t, { prefs: { layout: "landscape" } });
  await pip.open();
  assert.equal(requestedSizes[0].width, 500);
  assert.equal(requestedSizes[0].height, 300);
  const doc = windows[0].document;
  assert.equal(doc.title, "SpotiBai");
  const original = doc.getElementById("mini-player");
  assert.equal(original.dataset.layout, "landscape");
  assert.ok(doc.querySelector(".mini-brand-logo circle"));
  assert.equal(doc.querySelector(".mini-brand-name").textContent, "SpotiBai");
  assert.ok(doc.querySelector(".mini-main + .mini-lyrics-pane #mini-lyrics"));
  const before = calls.length;
  const select = doc.getElementById("mini-layout");
  select.value = "portrait";
  select.dispatchEvent(new windows[0].Event("change"));
  assert.equal(original.dataset.layout, "portrait");
  assert.equal(el("pip-layout").value, "portrait");
  assert.deepEqual(resized.at(-1), { width: 280, height: 460 });
  assert.equal(calls.length, before, "layout does not touch playback or issue duplicate lyrics requests");
  assert.equal(metrics().requested, 1);
  assert.equal(doc.getElementById("mini-player"), original);
  await pip.close();
  await pip.open();
  assert.equal(requestedSizes[1].width, 280);
  assert.equal(windows[1].document.getElementById("mini-layout").value, "portrait");
  assert.equal(JSON.parse(w.localStorage.getItem("spotibai:mini-player")).layout, "portrait");
});

test("a denied desktop resize still updates the content layout and retains controls/lyrics", async (t) => {
  const { w, pip, windows } = setup(t);
  await pip.open();
  windows[0].resizeTo = () => { throw new Error("OS refused resize"); };
  assert.doesNotThrow(() => w.SB.visuals.setLayout("landscape"));
  const doc = windows[0].document;
  assert.equal(doc.getElementById("mini-player").dataset.layout, "landscape");
  assert.ok(doc.getElementById("mini-next"));
  assert.equal(doc.querySelector("#mini-lyrics .active").textContent, "Current lyric");
});

test("mobile/tablet video and WebKit PiP render portrait or side-by-side landscape without replacing the stream", async (t) => {
  for (const kind of ["video", "webkit"]) {
    const { w, pip, el, canvases, textPositions, drawn, metrics, images } = setup(t, { kind, width: 820 });
    await pip.open();
    const canvas = canvases[0];
    const video = w.document.querySelector(".pip-video-source");
    const originalStream = video.srcObject;
    assert.ok(canvas.height > canvas.width);
    assert.equal(textPositions.find((row) => row.text === "Current lyric").x, 320);
    assert.ok(drawn.includes("SpotiBai"));
    images[0].load();
    textPositions.length = 0;
    el("bn-pip").click();
    el("pip-layout").value = "landscape";
    el("pip-layout").dispatchEvent(new w.Event("change"));
    assert.ok(canvas.width > canvas.height);
    const title = textPositions.find((row) => row.text === "Test song");
    const lyric = textPositions.find((row) => row.text === "Current lyric");
    assert.ok(lyric.x > title.x, "lyrics are at the side, not below the cover");
    assert.equal(lyric.color, "#effff3", "active synced line remains highlighted");
    assert.ok(lyric.y < canvas.height - 40);
    assert.equal(video.srcObject, originalStream);
    assert.equal(metrics().captures, 1);
    assert.equal(pip.isOpen(), true);
    assert.equal(el("mini-layout").value, "landscape");
    w.SB.visuals.setLayout("portrait");
    assert.ok(canvas.height > canvas.width);
    assert.equal(video.srcObject, originalStream);
  }
});

test("saved landscape layout applies on initial native PiP open, including hidden art/lyrics states", async (t) => {
  const { w, pip, canvases, textPositions, drawn, el } = setup(t, { kind: "video", width: 390, prefs: { layout: "landscape", art: "hidden", lyrics: false } });
  await pip.open();
  assert.ok(canvases[0].width > canvases[0].height);
  assert.equal(drawn.includes("Current lyric"), false);
  assert.ok(drawn.includes("SpotiBai"));
  w.SB.visuals.setLyricsVisible(true);
  assert.equal(textPositions.at(-2).text, "Next lyric");
  assert.equal(el("pip-layout").value, "landscape");
  assert.equal(w.SB.visuals.getMode(), "hidden");
});

test("compact PiP viewport owns responsive styles without constraining the source page", async (t) => {
  const { w, pip, windows, requestedSizes } = setup(t, { width: 390 });
  await pip.open();
  const doc = windows[0].document;
  assert.ok(doc.documentElement.classList.contains("pip-document"));
  assert.equal(w.document.documentElement.classList.contains("pip-document"), false);
  assert.equal(requestedSizes[0].width, 280);
  assert.equal(requestedSizes[0].height, 460);
  const injected = [...doc.querySelectorAll("style")].map((style) => style.textContent).join("\n");
  assert.doesNotMatch(injected, /max-height: (240px|max\(120px)/, "no inline fixed lyric height overrides responsive flex sizing");
  const css = fs.readFileSync(path.join(__dirname, "../css/styles.css"), "utf8");
  assert.match(css, /\.pip-document body #mini-player \{[^}]*height: 100dvh;/);
  assert.match(css, /\.pip-document #mini-player \.mini-art-wrap \{[^}]*clamp\(44px, 20dvh, 156px\)/);
  assert.match(css, /\.pip-document #mini-player #mini-title \{ font-size: clamp\(/);
  assert.match(css, /\.pip-document #mini-lyrics \{[^}]*flex: 1;[^}]*max-height: none;/);
  for (const size of ["s", "m", "l"]) {
    assert.ok(css.includes(`.pip-document .mini-lyrics[data-size="${size}"] { --mini-line-size: clamp(`));
  }
});

test("manual resize leaves the chosen layout, real controls, clock and stream ownership intact", async (t) => {
  const { w, pip, windows, resized, metrics, clock, calls, tick, snapshot } = setup(t);
  snapshot({ options: { view: "karaoke", size: "l", align: "left" } });
  await pip.open();
  const win = windows[0];
  const doc = win.document;
  const player = doc.getElementById("mini-player");
  const play = doc.getElementById("mini-play");
  const lyrics = doc.getElementById("mini-lyrics");
  for (const layout of ["portrait", "landscape"]) {
    w.SB.visuals.setLayout(layout);
    const resizeRequests = resized.length;
    for (const [width, height] of [[240, 360], [420, 260], [800, 600], [200, 240]]) {
      Object.defineProperty(win, "innerWidth", { configurable: true, value: width });
      Object.defineProperty(win, "innerHeight", { configurable: true, value: height });
      win.dispatchEvent(new win.Event("resize"));
      clock.current = 15;
      tick();
      assert.equal(player.dataset.layout, layout);
      assert.equal(doc.getElementById("mini-play"), play, "no duplicate controls on resize");
      assert.equal(lyrics.dataset.size, "l");
      assert.equal(lyrics.dataset.align, "left");
      assert.equal(lyrics.dataset.view, "karaoke");
      assert.ok(lyrics.querySelector(".active .k-done"));
    }
    assert.equal(resized.length, resizeRequests, "never snaps manual window size back to defaults");
    play.click();
    assert.equal(calls.at(-1), "toggle");
  }
  assert.equal(metrics().requested, 1);
  assert.equal(metrics().captures, 0, "desktop keeps the original shared DOM, not another player");
});

test("artwork labels shrink to their own group without breaking words or losing selection", async (t) => {
  const { w, pip, windows } = setup(t);
  await pip.open();
  w.SB.visuals.setLayout("landscape");
  const group = windows[0].document.querySelector(".mini-art-options");
  assert.equal(group.getAttribute("aria-label"), "Player artwork style");
  for (const mode of ["vinyl", "square", "hidden"]) {
    const button = group.querySelector(`[data-mini-art="${mode}"]`);
    button.click();
    assert.equal(w.SB.visuals.getMode(), mode);
    assert.equal(button.getAttribute("aria-pressed"), "true");
    assert.equal(group.querySelectorAll('[aria-pressed="true"]').length, 1);
  }
  const css = fs.readFileSync(path.join(__dirname, "../css/styles.css"), "utf8");
  assert.match(css, /\.pip-document \.mini-art-options \{[^}]*container-type: inline-size;[^}]*width: min\(100%, 210px\);/);
  assert.match(css, /\.pip-document \.mini-art-options button \{[^}]*font-size: clamp\(5px, 8cqi, 12px\);[^}]*white-space: nowrap;[^}]*overflow-wrap: normal;/);
  assert.doesNotMatch(css, /\.pip-document \.mini-art-options button \{[^}]*overflow-wrap: anywhere;/);
});


test("floating layout and lyrics controls are right-aligned borderless white text with keyboard focus", () => {
  const css = fs.readFileSync(path.join(__dirname, "../css/styles.css"), "utf8");
  const layout = css.match(/\n\.mini-layout \{([^}]+)\}/)[1];
  const lyrics = css.match(/\.mini-player \.mini-lyrics-toggle \{([^}]+)\}/)[1];
  for (const rule of [layout, lyrics]) {
    assert.match(rule, /border: 0;/);
    assert.match(rule, /color: #fff;/);
    assert.match(rule, /background: transparent;/);
    assert.match(rule, /text-align: right;/);
  }
  assert.match(layout, /appearance: none;/);
  assert.match(css, /\.pip-document #mini-player \.mini-lyrics-toggle \{[^}]*align-self: flex-end;[^}]*margin: 0 0 4px auto;/);
  assert.match(css, /\.mini-player \.mini-lyrics-toggle:focus-visible \{ outline: 2px solid #fff;/);
});


test("missing album art leaves a neutral PiP placeholder without requesting a YouTube thumbnail", async t => {
  const { w, pip, images, drawnImages } = setup(t, { kind: "video", width: 390 });
  w.SB.art.officialArtFor = () => "";
  await pip.open();
  assert.equal(images.length, 0);
  assert.equal(drawnImages.length, 0);
  assert.equal(pip.isOpen(), true);
});

test('adopted desktop play button uses the shared loading state and keeps its pause action',async t=>{
 const {App,pip,windows,w,calls}=setup(t);await pip.open();const b=windows[0].document.getElementById('mini-play');
 App.state.isBuffering=true;w.SB.visuals.renderPlayer();assert.equal(b.classList.contains('is-buffering'),true);assert.equal(b.getAttribute('aria-busy'),'true');assert.match(b.getAttribute('aria-label'),/Loading audio/);
 const count=calls.length;b.click();assert.ok(calls.length>count,'button stays interactive while waiting');
 App.state.isBuffering=false;App.state.isPlaying=true;w.SB.visuals.renderPlayer();assert.equal(b.classList.contains('is-buffering'),false);assert.equal(b.getAttribute('aria-label'),'Pause');
 App.state.isPlaying=false;w.SB.visuals.renderPlayer();assert.equal(b.getAttribute('aria-label'),'Play');
});

test('native canvas PiP exposes buffering feedback without modifying browser-owned controls',async t=>{
 const {App,pip,drawn,tick}=setup(t,{kind:'video'});await pip.open();App.state.isBuffering=true;tick();assert.ok(drawn.some(s=>s.startsWith('BUFFERING')));
 App.state.isBuffering=false;App.state.isPlaying=true;tick();assert.ok(drawn.at(-1));assert.ok(drawn.some(s=>s.startsWith('PLAYING')));
});

test('native buffering keeps the visual stream updating without redundant audio play and OS pause can cancel it',async t=>{
 const {w,App,pip,calls}=setup(t,{kind:'video'});await pip.open();App.state.isPlaying=false;App.state.isBuffering=true;
 calls.length=0;pip.syncPlayback();assert.equal(calls.includes('engine-play'),false);
 w.document.pictureInPictureElement.dispatchEvent(new w.Event('pause'));assert.ok(calls.includes('engine-pause'));
});
