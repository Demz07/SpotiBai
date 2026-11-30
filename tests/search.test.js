const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const core = require("../js/player-core.js");
const searchCore = require("../js/search.js");
const ID = "dQw4w9WgXcQ";
const ID2 = "UqyT8IEBkvY";
const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
const page = (id = ID, title = "Singer - Song") =>
  `<script>var ytInitialData = ${JSON.stringify({ contents: [{ videoRenderer: { videoId: id, title: { runs: [{ text: title }] }, ownerText: { runs: [{ text: "Singer" }] }, lengthText: { simpleText: "3:12" } } }] })};</script>`;
const reply = (body) => ({
  ok: true,
  text: async () => body,
  json: async () => body,
});

function setup(t, queue = [{ id: ID2, title: "Existing", artist: "Artist" }]) {
  const dom = new JSDOM(html, {
    url: "https://spotibai.test/",
    runScripts: "outside-only",
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  const calls = [];
  w.PlayerCore = core;
  w.SB = {
    art: {
      makeImg() {
        return w.document.createElement("img");
      },
    },
  };
  const App = {
    state: { queue },
    renderAll() {
      w.SB.search?.refreshQueueState();
    },
    openAddModal(opts) {
      calls.push(["modal", opts]);
    },
    playTrack(index, opts) {
      calls.push(["play", index, opts]);
    },
    flash() {},
  };
  for (const name of ["importer", "search"])
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, `../js/${name}.js`), "utf8"),
      dom.getInternalVMContext(),
    );
  w.SB.importer.init(App);
  w.SB.search.init(App);
  w.fetch = async (url) =>
    String(url).includes("noembed.com")
      ? reply({ title: "Singer - Song", author_name: "Singer" })
      : reply(page());
  return {
    w,
    App,
    calls,
    search: w.SB.search,
    el: (id) => w.document.getElementById(id),
  };
}

test("search normalizes only valid videos, deduplicates IDs and rejects arbitrary hosts/live streams", () => {
  const results = searchCore.normalizeResults([
    {
      type: "stream",
      url: `/watch?v=${ID}`,
      title: "Song",
      uploaderName: "Singer",
      duration: 192,
    },
    { videoId: ID, title: "Duplicate" },
    { videoId: `${ID}extra`, title: "Bad ID" },
    { url: `https://evil.test/watch?v=${ID2}`, title: "Bad host" },
    { type: "channel", videoId: ID2, title: "Not a video" },
    { videoId: ID2, title: "Live", liveNow: true },
  ]);
  assert.deepEqual(results, [
    { id: ID, title: "Song", author: "Singer", duration: 192 },
  ]);
});

test("YouTube HTML parsing handles nested/escaped JSON without eval or extracting unrelated IDs", () => {
  const title = 'Song with } braces and "quotes" <script>not code</script>';
  const data = searchCore.parseYouTubePage(page(ID, title));
  assert.equal(data[0].title, title);
  assert.equal(data[0].id, ID);
  assert.equal(data[0].duration, 192);
  assert.throws(() =>
    searchCore.parseYouTubePage("YouTube consent or bot-check page"),
  );
});

test("search displays real result data and Add queues once without interrupting existing playback", async (t) => {
  const { search, el, App, calls } = setup(t);
  el("yt-search-input").value = "Singer song";
  await search.search();
  assert.equal(el("yt-search-results").children.length, 1);
  const button = el("yt-search-results").querySelector("button");
  assert.equal(button.textContent, "+ Add");
  await button.onclick();
  assert.equal(App.state.queue.length, 2);
  assert.equal(App.state.queue[1].id, ID);
  assert.equal(App.state.queue[1].title, "SONG");
  assert.equal(calls.filter(([name]) => name === "play").length, 0);
  assert.equal(button.textContent, "In tracks ✓");
  await button.onclick();
  assert.equal(App.state.queue.length, 2);
  App.state.queue.pop();
  search.refreshQueueState();
  assert.equal(button.disabled, false);
});

test("adding the first search result cues it without autoplay", async (t) => {
  const { search, el, App, calls } = setup(t, []);
  el("yt-search-input").value = "Song";
  await search.search();
  await el("yt-search-results").querySelector("button").onclick();
  assert.equal(App.state.queue.length, 1);
  const play = calls.find(([name]) => name === "play");
  assert.equal(play[1], 0);
  assert.equal(play[2].autoplay, false);
});

test("failed YouTube proxy falls back to public video search; untrusted title text is not HTML", async (t) => {
  const { w, search, el } = setup(t);
  let requests = 0;
  w.fetch = async () => {
    requests++;
    if (requests === 1) throw new Error("blocked proxy");
    return reply({
      items: [
        {
          type: "stream",
          url: `/watch?v=${ID}`,
          title: "<img src=x onerror=alert(1)>",
          uploaderName: "Singer",
        },
      ],
    });
  };
  el("yt-search-input").value = "Song";
  await search.search();
  assert.equal(requests, 2);
  assert.equal(
    el("yt-search-results").querySelector("a").textContent,
    "<img src=x onerror=alert(1)>",
  );
  assert.equal(
    el("yt-search-results").querySelectorAll("img").length,
    1,
    "only the deliberately created thumbnail exists",
  );
});

test("new queries and cancellation prevent stale responses from replacing results", async (t) => {
  const { w, search, el } = setup(t);
  let resolve;
  w.fetch = () =>
    new Promise((done) => {
      resolve = done;
    });
  el("yt-search-input").value = "Old query";
  const old = search.search();
  w.fetch = async () => reply(page(ID2, "New result"));
  el("yt-search-input").value = "New query";
  await search.search();
  resolve(reply(page(ID, "Stale result")));
  await old;
  assert.equal(
    el("yt-search-results").querySelector("a").textContent,
    "New result",
  );
  w.fetch = () =>
    new Promise((done) => {
      resolve = done;
    });
  const pending = search.search();
  search.cancel();
  resolve(reply(page()));
  await pending;
  assert.equal(el("yt-search-results").getAttribute("aria-busy"), "false");
  assert.equal(el("yt-search-status").textContent, "Search cancelled.");
});

test("empty queries, no results and total outage have honest states and a YouTube fallback", async (t) => {
  const { w, search, el } = setup(t);
  let requests = 0;
  w.fetch = async () => {
    requests++;
    throw new Error("offline");
  };
  el("yt-search-input").value = "   ";
  await search.search();
  assert.equal(requests, 0);
  el("yt-search-input").value = "artist & song";
  await search.search();
  assert.equal(requests, 3);
  assert.match(el("yt-search-status").textContent, /unavailable/);
  assert.equal(
    el("yt-search-external").href,
    "https://www.youtube.com/results?search_query=artist%20%26%20song",
  );
  w.fetch = async () =>
    reply('<script>var ytInitialData = {"contents": []};</script>');
  await search.search();
  assert.match(el("yt-search-status").textContent, /No videos found/);
});

test("provider timeouts abort requests, exhaust fallbacks and clear busy state", async (t) => {
  const { w, search, el } = setup(t);
  const setTimeout = w.setTimeout.bind(w);
  w.setTimeout = (fn, delay) =>
    delay === 4500 ? setTimeout(fn, 1) : setTimeout(fn, delay);
  let aborted = 0;
  w.fetch = (url, { signal }) =>
    new Promise((resolve, reject) => {
      signal.addEventListener(
        "abort",
        () => {
          aborted++;
          reject(new Error("timeout"));
        },
        { once: true },
      );
    });
  el("yt-search-input").value = "Song";
  await search.search();
  assert.equal(aborted, 3);
  assert.equal(el("yt-search-results").getAttribute("aria-busy"), "false");
  assert.match(el("yt-search-status").textContent, /unavailable/);
});
