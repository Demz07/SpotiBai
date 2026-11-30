const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../js/player-core.js");
const {
  parseBulkInput,
  extractSeedFromMixId,
  looksLikeYouTubePaste,
  parseTrackTitle,
  formatTime,
  shadeHex,
  indexAfterRemoval,
  nextIndex,
  prevIndex,
  nextPlayableIndex,
  shuffled,
  pickShuffleNext,
  serializeQueue,
  parseSavedQueue,
  needsMetadata,
  filterTrackIndices,
  matchRanges,
  classifyMetaFailure,
  importProgressView,
  cleanLyricsQuery,
  parseLRC,
  lyricIndexAt,
  pickLyricsMatch,
  normalizeLyricsOptions,
  lyricLineProgress,
} = require("../js/player-core.js");

const ID = "dQw4w9WgXcQ";
const ID2 = "UqyT8IEBkvY";

test("parseBulkInput: common YouTube URL shapes", () => {
  const urls = [
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}?si=abc`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/live/${ID}`,
    `https://music.youtube.com/watch?v=${ID}&feature=share`,
    `https://www.youtube.com/watch?app=desktop&v=${ID}`,
  ];
  for (const url of urls) {
    assert.deepEqual(
      parseBulkInput(url),
      { videoIds: [ID], playlists: [] },
      url,
    );
  }
});

test("parseBulkInput: watch URL with a radio mix keeps both video and list", () => {
  const out = parseBulkInput(
    `https://www.youtube.com/watch?v=${ID}&list=RD${ID}&start_radio=1`,
  );
  assert.deepEqual(out.videoIds, [ID]);
  assert.deepEqual(out.playlists, [{ listId: `RD${ID}`, seedId: ID }]);
});

test("parseBulkInput: playlist URL without a video", () => {
  const out = parseBulkInput(
    "https://youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI",
  );
  assert.deepEqual(out.videoIds, []);
  assert.deepEqual(out.playlists, [
    { listId: "PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI", seedId: null },
  ]);
});

test("parseBulkInput: de-duplicates across separators", () => {
  const out = parseBulkInput(
    `https://youtu.be/${ID}, https://www.youtube.com/watch?v=${ID}\n"https://youtu.be/${ID2}"`,
  );
  assert.deepEqual(out.videoIds, [ID, ID2]);
});

test("parseBulkInput: clean list of bare IDs is accepted", () => {
  const out = parseBulkInput(`${ID} ${ID2}\nRD${ID}`);
  assert.deepEqual(out.videoIds, [ID, ID2]);
  assert.deepEqual(out.playlists, [{ listId: `RD${ID}`, seedId: ID }]);
});

test("parseBulkInput: regression — 11-letter words in free text are not tracks", () => {
  const out = parseBulkInput(
    `check this out https://youtu.be/${ID} really interesting information`,
  );
  assert.deepEqual(out, { videoIds: [ID], playlists: [] });
});

test("parseBulkInput: plain lowercase 11-letter word alone is rejected", () => {
  assert.deepEqual(parseBulkInput("information"), {
    videoIds: [],
    playlists: [],
  });
});

test("parseBulkInput: empty / junk input", () => {
  assert.deepEqual(parseBulkInput(""), { videoIds: [], playlists: [] });
  assert.deepEqual(parseBulkInput(null), { videoIds: [], playlists: [] });
  assert.deepEqual(parseBulkInput("hello world"), {
    videoIds: [],
    playlists: [],
  });
});

test("parseBulkInput: 'v=' only counts as a query parameter", () => {
  // "rev=" must not be read as "v=".
  assert.deepEqual(
    parseBulkInput(`https://example.com/?rev=${ID}`).videoIds,
    [],
  );
});

test("extractSeedFromMixId", () => {
  assert.equal(extractSeedFromMixId(`RD${ID}`), ID);
  assert.equal(extractSeedFromMixId(`RDAMVM${ID}`), ID);
  assert.equal(extractSeedFromMixId(`RDEM${ID}`), ID);
  assert.equal(extractSeedFromMixId("RDCMUCabcdefghijklmnopqrstuv"), null);
  assert.equal(
    extractSeedFromMixId("PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI"),
    null,
  );
  assert.equal(extractSeedFromMixId(""), null);
  assert.equal(extractSeedFromMixId(null), null);
});

test("looksLikeYouTubePaste", () => {
  assert.equal(looksLikeYouTubePaste(`https://youtu.be/${ID}`), true);
  assert.equal(
    looksLikeYouTubePaste(`https://youtube.com/watch?v=${ID}`),
    true,
  );
  assert.equal(looksLikeYouTubePaste("foo?list=PL123"), true);
  assert.equal(looksLikeYouTubePaste(` ${ID} `), true);
  assert.equal(looksLikeYouTubePaste("information"), false);
  assert.equal(looksLikeYouTubePaste("just some notes"), false);
  assert.equal(looksLikeYouTubePaste(""), false);
});

test("parseTrackTitle", () => {
  assert.deepEqual(
    parseTrackTitle(
      "Bruno Mars - 24K Magic (Official Music Video)",
      "Bruno Mars",
    ),
    { artist: "BRUNO MARS", title: "24K MAGIC" },
  );
  assert.deepEqual(parseTrackTitle("A - B - C [Official Audio]", "x"), {
    artist: "A",
    title: "B - C",
  });
  assert.deepEqual(parseTrackTitle("Sandstorm", "Darude"), {
    artist: "DARUDE",
    title: "SANDSTORM",
  });
  assert.deepEqual(parseTrackTitle("Untitled", undefined), {
    artist: "YOUTUBE",
    title: "UNTITLED",
  });
});

test("formatTime", () => {
  assert.equal(formatTime(0), "00:00");
  assert.equal(formatTime(undefined), "00:00");
  assert.equal(formatTime(NaN), "00:00");
  assert.equal(formatTime(-5), "00:00");
  assert.equal(formatTime(59.9), "00:59");
  assert.equal(formatTime(226), "03:46");
  assert.equal(formatTime(3725), "62:05");
});

test("shadeHex", () => {
  assert.equal(shadeHex("#808080", 0), "#808080");
  assert.equal(shadeHex("#ffffff", 50), "#ffffff");
  assert.equal(shadeHex("#000000", -50), "#000000");
  assert.equal(shadeHex("#000000", 100), "#ffffff");
  assert.equal(shadeHex("#102030", 10), "#2a3a4a");
});

test("indexAfterRemoval: keeps the playing song selected", () => {
  // queue [A,B,C,D], playing C (2)
  assert.equal(indexAfterRemoval(2, 0, 3), 1); // remove A -> C is now index 1
  assert.equal(indexAfterRemoval(2, 3, 3), 2); // remove D -> unchanged
  assert.equal(indexAfterRemoval(2, 2, 3), 2); // remove C -> D slides in
  assert.equal(indexAfterRemoval(3, 3, 3), 2); // remove last current -> new last
  assert.equal(indexAfterRemoval(0, 0, 0), 0); // emptied
});

test("nextIndex / prevIndex wrap around", () => {
  assert.equal(nextIndex(0, 4, false), 1);
  assert.equal(nextIndex(3, 4, false), 0);
  assert.equal(prevIndex(0, 4), 3);
  assert.equal(prevIndex(2, 4), 1);
  assert.equal(nextIndex(0, 0, false), 0);
  assert.equal(prevIndex(0, 0), 0);
});

test("nextIndex shuffle never repeats the current track and covers the rest", () => {
  const seen = new Set();
  for (const r of [0, 0.2, 0.4, 0.6, 0.8, 0.999]) {
    const idx = nextIndex(2, 5, true, () => r);
    assert.notEqual(idx, 2);
    assert.ok(idx >= 0 && idx < 5);
    seen.add(idx);
  }
  assert.deepEqual([...seen].sort(), [0, 1, 3, 4]);
  // Single-track queue in shuffle just stays put.
  assert.equal(
    nextIndex(0, 1, true, () => 0.5),
    0,
  );
});

test("nextPlayableIndex walks the queue and skips unplayable tracks", () => {
  assert.equal(nextPlayableIndex(0, 4), 1);
  assert.equal(nextPlayableIndex(3, 4), 0);
  const bad = new Set([1, 2]);
  assert.equal(
    nextPlayableIndex(0, 4, (i) => !bad.has(i)),
    3,
  );
  assert.equal(
    nextPlayableIndex(3, 4, (i) => !bad.has(i)),
    0,
  );
  // Only the current track is playable -> replay it.
  assert.equal(
    nextPlayableIndex(0, 3, (i) => i === 0),
    0,
  );
  // Nothing playable at all.
  assert.equal(
    nextPlayableIndex(0, 3, () => false),
    -1,
  );
  assert.equal(nextPlayableIndex(0, 0), -1);
  // Single track queue loops onto itself.
  assert.equal(nextPlayableIndex(0, 1), 0);
});

test("shuffled is a permutation", () => {
  const src = ["a", "b", "c", "d", "e"];
  const out = shuffled(src, () => 0.3);
  assert.deepEqual([...out].sort(), src);
  assert.deepEqual(src, ["a", "b", "c", "d", "e"]); // input untouched
});

test("pickShuffleNext plays every song once before repeating", () => {
  const ids = ["a", "b", "c", "d", "e"];
  let rnd = 0.137;
  const random = () => (rnd = (rnd * 9301 + 0.49297) % 1);
  let current = "a";
  let bag = [];
  const played = [];
  for (let i = 0; i < 4; i++) {
    ({ id: current, bag } = pickShuffleNext(ids, current, bag, random));
    played.push(current);
  }
  // The 4 other songs, each exactly once, never the starting song.
  assert.deepEqual([...played].sort(), ["b", "c", "d", "e"]);
  // Next round refills and still never repeats the song just played.
  const next = pickShuffleNext(ids, current, bag, random);
  assert.notEqual(next.id, current);
});

test("pickShuffleNext adapts to queue edits and unplayable songs", () => {
  // Bag mentions a removed song ("x") and a failed one ("c").
  const out = pickShuffleNext(
    ["a", "b", "c"],
    "a",
    ["x", "c", "b"],
    Math.random,
    (id) => id !== "c",
  );
  assert.deepEqual(out, { id: "b", bag: [] });
  // Newly added songs join when the bag refills.
  const refill = pickShuffleNext(["a", "b", "n"], "b", [], () => 0);
  assert.ok(["a", "n"].includes(refill.id));
  assert.deepEqual([refill.id, ...refill.bag].sort(), ["a", "n"]);
  // Only the current song is playable -> stay on it; nothing -> null.
  assert.equal(
    pickShuffleNext(["a", "b"], "a", [], Math.random, (id) => id === "a").id,
    "a",
  );
  assert.equal(
    pickShuffleNext(["a", "b"], "a", [], Math.random, () => false).id,
    null,
  );
});

test("saved queue round-trips id/title/artist and the current song", () => {
  const tracks = [
    { id: ID, title: "NEVER GONNA", artist: "RICK", failed: true },
    { id: ID2, title: "24K MAGIC", artist: "BRUNO MARS" },
  ];
  const restored = parseSavedQueue(serializeQueue(tracks, 1));
  assert.deepEqual(restored, {
    tracks: [
      { id: ID, title: "NEVER GONNA", artist: "RICK" }, // transient flags dropped
      { id: ID2, title: "24K MAGIC", artist: "BRUNO MARS" },
    ],
    currentIndex: 1,
  });
});

test("an emptied queue stays empty (no defaults coming back)", () => {
  assert.deepEqual(parseSavedQueue(serializeQueue([], 0)), {
    tracks: [],
    currentIndex: 0,
  });
});

test("parseSavedQueue rejects junk and sanitises hand-edited storage", () => {
  assert.equal(parseSavedQueue(null), null);
  assert.equal(parseSavedQueue(""), null);
  assert.equal(parseSavedQueue("{not json"), null);
  assert.equal(parseSavedQueue(JSON.stringify({ tracks: "nope" })), null);
  const out = parseSavedQueue(
    JSON.stringify({
      tracks: [
        { id: ID, title: "  OK  ", artist: "" },
        { id: ID }, // duplicate
        { id: "<script>bad" }, // invalid id
        null,
        { id: ID2, title: 42, artist: "A".repeat(500) },
      ],
      currentIndex: 99,
    }),
  );
  assert.equal(out.tracks.length, 2);
  assert.deepEqual(out.tracks[0], { id: ID, title: "OK", artist: "YOUTUBE" });
  assert.equal(out.tracks[1].title, `TRACK ${ID2.slice(0, 5)}`);
  assert.equal(out.tracks[1].artist.length, 200);
  assert.equal(out.currentIndex, 0); // out of range -> first song
});

test("serializeQueue skips invalid tracks and caps the size", () => {
  const many = Array.from({ length: 600 }, (_, i) => ({
    id: `abcdefghi${String(i).padStart(2, "0")}`.slice(0, 11),
    title: "T",
    artist: "A",
  }));
  const data = JSON.parse(serializeQueue([...many, { id: "bad" }], 5));
  assert.equal(data.tracks.length <= 500, true);
  assert.equal(data.currentIndex, 5);
});

test("needsMetadata only flags placeholder names", () => {
  assert.equal(
    needsMetadata({ title: "TRACK dQw4w", artist: "LOADING..." }),
    true,
  );
  assert.equal(needsMetadata({ title: "X", artist: "LOADING MIX..." }), true);
  assert.equal(
    needsMetadata({ title: "24K MAGIC", artist: "BRUNO MARS" }),
    false,
  );
  assert.equal(needsMetadata(null), false);
});

const QUEUE = [
  { id: "UqyT8IEBkvY", title: "24K MAGIC", artist: "BRUNO MARS" },
  {
    id: "OPf0YbXqDm0",
    title: "UPTOWN FUNK",
    artist: "MARK RONSON FT. BRUNO MARS",
  },
  { id: "fJ9rUzIMcZQ", title: "BOHEMIAN RHAPSODY", artist: "QUEEN" },
  { id: "aaaaaaaaaaa", title: "HALO", artist: "Beyoncé" },
];

test("search: empty query shows every song", () => {
  assert.deepEqual(filterTrackIndices(QUEUE, ""), [0, 1, 2, 3]);
  assert.deepEqual(filterTrackIndices(QUEUE, "   "), [0, 1, 2, 3]);
});

test("search: matches artist or title, any case, all words in any order", () => {
  assert.deepEqual(filterTrackIndices(QUEUE, "bruno"), [0, 1]);
  assert.deepEqual(filterTrackIndices(QUEUE, "funk bruno"), [1]);
  assert.deepEqual(filterTrackIndices(QUEUE, "queen rhap"), [2]);
  assert.deepEqual(filterTrackIndices(QUEUE, "bruno queen"), []);
});

test("search: ignores accents and can find a video ID", () => {
  assert.deepEqual(filterTrackIndices(QUEUE, "beyonce"), [3]);
  assert.deepEqual(filterTrackIndices(QUEUE, "BEYONCÉ"), [3]);
  assert.deepEqual(filterTrackIndices(QUEUE, "fJ9rUz"), [2]);
});

test("search: original song numbers are kept (indices, not positions)", () => {
  assert.deepEqual(filterTrackIndices([null, ...QUEUE], "halo"), [4]);
});

test("matchRanges gives merged highlight ranges in the original text", () => {
  assert.deepEqual(matchRanges("BRUNO MARS - 24K MAGIC", "mars mag"), [
    [6, 10],
    [17, 20],
  ]);
  assert.deepEqual(matchRanges("Beyoncé", "once"), [[3, 7]]);
  assert.deepEqual(matchRanges("aaaa", "aa a"), [[0, 4]]);
  assert.deepEqual(matchRanges("anything", ""), []);
});

test("classifyMetaFailure reads oEmbed / noembed errors", () => {
  assert.equal(classifyMetaFailure(401), "blocked");
  assert.equal(classifyMetaFailure(403), "blocked");
  assert.equal(classifyMetaFailure(404), "missing");
  assert.equal(classifyMetaFailure(0, "400 Bad Request"), "missing"); // noembed, bad/deleted ID
  assert.equal(classifyMetaFailure(0, "401 Unauthorized"), "blocked");
  assert.equal(classifyMetaFailure(0, "Embedding disabled"), "blocked");
  // Can't tell: keep the song, don't mark it bad.
  assert.equal(classifyMetaFailure(500), null);
  assert.equal(classifyMetaFailure(429, "Too Many Requests"), null);
  assert.equal(classifyMetaFailure(0, ""), null);
});

test("import progress: opening a playlist is indeterminate", () => {
  const v = importProgressView({ playlistsPending: 1 });
  assert.equal(v.busy, true);
  assert.equal(v.tone, "busy");
  assert.equal(v.label, "OPENING PLAYLIST...");
  assert.equal(v.percent, 0);
});

test("import progress: counts up while checking songs", () => {
  const v = importProgressView({ expected: 4, ok: 2, blocked: 1 });
  assert.equal(v.count, "3/4");
  assert.equal(v.percent, 75);
  assert.deepEqual(v.segments, { ok: 50, bad: 25, unknown: 0 });
  assert.equal(v.lcd, "ADDING 3/4");
  assert.equal(v.busy, false);
});

test("import progress: final verdicts", () => {
  const allOk = importProgressView({ expected: 3, ok: 3, finished: true });
  assert.equal(allOk.tone, "ok");
  assert.equal(allOk.label, "ALL 3 SONGS ADDED OK");
  assert.equal(allOk.percent, 100);

  const one = importProgressView({ expected: 1, ok: 1, finished: true });
  assert.equal(one.label, "SONG ADDED OK");

  const some = importProgressView({
    expected: 5,
    ok: 4,
    missing: 1,
    finished: true,
  });
  assert.equal(some.tone, "warn");
  assert.equal(some.label, "4 OK - 1 CAN'T PLAY");

  const none = importProgressView({ expected: 1, blocked: 1, finished: true });
  assert.equal(none.tone, "bad");
  assert.equal(none.label, "SONG CAN'T PLAY");

  const offline = importProgressView({
    expected: 2,
    unknown: 2,
    finished: true,
  });
  assert.equal(offline.tone, "warn");
  assert.equal(offline.label, "2 SONGS ADDED - 2 NOT CHECKED");

  const dup = importProgressView({ duplicates: 2, finished: true });
  assert.equal(dup.label, "ALREADY IN QUEUE");
  assert.deepEqual(dup.chips, [{ kind: "dup", text: "2 ALREADY IN QUEUE" }]);

  const failedList = importProgressView({ playlistsFailed: 1, finished: true });
  assert.equal(failedList.tone, "bad");
  assert.equal(failedList.label, "COULDN'T OPEN PLAYLIST");
});

test("import progress: after removing the bad songs it reports the rest", () => {
  const v = importProgressView({
    expected: 5,
    ok: 5,
    removed: 2,
    finished: true,
  });
  assert.equal(v.tone, "ok");
  assert.equal(v.label, "ALL 5 SONGS ADDED OK");
  assert.deepEqual(
    v.chips.map((c) => c.text),
    ["5 OK", "2 REMOVED"],
  );
});

test("cleanLyricsQuery strips YouTube noise but keeps real title parts", () => {
  assert.deepEqual(
    cleanLyricsQuery(
      "UPTOWN FUNK (OFFICIAL VIDEO)",
      "MARK RONSON FT. BRUNO MARS",
    ),
    { track: "UPTOWN FUNK", artist: "MARK RONSON" },
  );
  assert.deepEqual(
    cleanLyricsQuery(
      "Despacito ft. Daddy Yankee [Official Music Video] | 4K",
      "LuisFonsiVEVO",
    ),
    { track: "Despacito", artist: "LuisFonsi" },
  );
  assert.deepEqual(
    cleanLyricsQuery("Blinding Lights (Remix)", "The Weeknd - Topic"),
    {
      track: "Blinding Lights (Remix)",
      artist: "The Weeknd",
    },
  );
  assert.deepEqual(cleanLyricsQuery("Song (Lyrics)", "YOUTUBE"), {
    track: "Song",
    artist: "",
  });
  assert.deepEqual(
    cleanLyricsQuery("THE SOUND OF SILENCE", "SIMON & GARFUNKEL"),
    {
      track: "THE SOUND OF SILENCE",
      artist: "SIMON & GARFUNKEL",
    },
  );
});

test("parseLRC reads timestamps, repeats, gaps and offset", () => {
  assert.deepEqual(
    parseLRC(
      "[ti:Song]\n[ar:Artist]\n[00:01.50]Hi\n[00:10.00][01:00.5] chorus\n[00:05.00]",
    ),
    [
      { time: 1.5, text: "Hi" },
      { time: 5, text: "" },
      { time: 10, text: "chorus" },
      { time: 60.5, text: "chorus" },
    ],
  );
  assert.deepEqual(parseLRC("[offset:+500]\n[00:02.00]a"), [
    { time: 1.5, text: "a" },
  ]);
  assert.deepEqual(parseLRC("no timestamps here"), []);
  assert.deepEqual(parseLRC(null), []);
});

test("lyricIndexAt finds the line being sung", () => {
  const lines = [{ time: 1 }, { time: 5 }, { time: 9 }];
  assert.equal(lyricIndexAt(lines, 0.5), -1);
  assert.equal(lyricIndexAt(lines, 1), 0);
  assert.equal(lyricIndexAt(lines, 6), 1);
  assert.equal(lyricIndexAt(lines, 100), 2);
  assert.equal(lyricIndexAt([], 3), -1);
});

test("pickLyricsMatch prefers synced lyrics with the closest length", () => {
  const plain = { id: 1, duration: 226, plainLyrics: "x" };
  const syncedFar = { id: 2, duration: 400, syncedLyrics: "[00:01.00]x" };
  const syncedNear = { id: 3, duration: 229, syncedLyrics: "[00:01.00]x" };
  const empty = { id: 4, duration: 226 };
  assert.equal(
    pickLyricsMatch([plain, syncedFar, syncedNear, empty], 226).id,
    3,
  );
  // A much longer cut loses to plain lyrics of the right length...
  assert.equal(pickLyricsMatch([plain, syncedFar], 226).id, 1);
  // ...but is still used when it's the only match for artist + title.
  assert.equal(pickLyricsMatch([syncedFar], 226).id, 2);
  // Length unknown: first synced one wins.
  assert.equal(pickLyricsMatch([plain, syncedFar, syncedNear], 0).id, 2);
  // Title-only searches cap the length difference.
  assert.equal(pickLyricsMatch([syncedFar], 226, 15), null);
  assert.equal(pickLyricsMatch([syncedNear], 226, 15).id, 3);
  assert.equal(pickLyricsMatch([], 100), null);
  assert.equal(pickLyricsMatch(null, 100), null);
});

test("normalizeLyricsOptions fills defaults and rejects bad values", () => {
  const defaults = {
    view: "scroll",
    size: "m",
    align: "left",
    art: "square",
    lcd: "on",
  };
  assert.deepEqual(normalizeLyricsOptions(null), defaults);
  assert.deepEqual(normalizeLyricsOptions("{broken"), defaults);
  assert.deepEqual(
    normalizeLyricsOptions(
      JSON.stringify({ view: "karaoke", size: "xxl", art: "vinyl", extra: 1 }),
    ),
    { view: "karaoke", size: "m", align: "left", art: "vinyl", lcd: "on" },
  );
  assert.deepEqual(
    normalizeLyricsOptions({
      view: "focus",
      size: "l",
      align: "center",
      art: "hide",
      lcd: "off",
    }),
    { view: "focus", size: "l", align: "center", art: "hide", lcd: "off" },
  );
});

test("lyricLineProgress measures how far through the current line we are", () => {
  const lines = [{ time: 10 }, { time: 14 }, { time: 20 }];
  assert.equal(lyricLineProgress(lines, 0, 10, 60), 0);
  assert.equal(lyricLineProgress(lines, 0, 12, 60), 0.5);
  assert.equal(lyricLineProgress(lines, 1, 20, 60), 1);
  // Last line: ~4s long, or until the song ends.
  assert.equal(lyricLineProgress(lines, 2, 22, 60), 0.5);
  assert.equal(lyricLineProgress(lines, 2, 21, 22), 0.5);
  assert.equal(lyricLineProgress(lines, -1, 5, 60), 0);
  assert.equal(lyricLineProgress([], 0, 5, 60), 0);
});

test("predictNextIndex mirrors nextTrack for preloading lyrics", () => {
  const ids = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc"];
  assert.equal(core.predictNextIndex({ ids, currentIndex: 0 }), 1);
  assert.equal(core.predictNextIndex({ ids, currentIndex: 2 }), 0);
  assert.equal(
    core.predictNextIndex({ ids, currentIndex: 0, isPlayable: (i) => i !== 1 }),
    2,
  );
  assert.equal(
    core.predictNextIndex({ ids, currentIndex: 1, repeat: true }),
    1,
  );
  assert.equal(
    core.predictNextIndex({
      ids,
      currentIndex: 0,
      shuffle: true,
      bag: ["zzzzzzzzzzz", "aaaaaaaaaaa", "ccccccccccc"],
    }),
    2,
  );
  // Empty bag: next is a random pick, so it can't be predicted.
  assert.equal(
    core.predictNextIndex({ ids, currentIndex: 0, shuffle: true, bag: [] }),
    -1,
  );
  // ...unless only one other song is left.
  assert.equal(
    core.predictNextIndex({
      ids: ids.slice(0, 2),
      currentIndex: 0,
      shuffle: true,
      bag: [],
    }),
    1,
  );
  assert.equal(core.predictNextIndex({ ids: [], currentIndex: 0 }), -1);
  assert.equal(
    core.predictNextIndex({ ids, currentIndex: 0, isPlayable: () => false }),
    -1,
  );
});

test("lyrics offsets round-trip, clamp and drop junk", () => {
  const m = core.parseLyricsOffsets(
    JSON.stringify({
      aaaaaaaaaaa: 1.25,
      bbbbbbbbbbb: -99,
      ccccccccccc: 0,
      "bad id": 3,
      ddddddddddd: "x",
    }),
  );
  assert.deepEqual(
    [...m.entries()],
    [
      ["aaaaaaaaaaa", 1.3],
      ["bbbbbbbbbbb", -90],
    ],
  );
  assert.deepEqual(
    [...core.parseLyricsOffsets(core.serializeLyricsOffsets(m)).entries()],
    [...m.entries()],
  );
  assert.equal(core.parseLyricsOffsets("{nope").size, 0);
  assert.equal(core.parseLyricsOffsets(null).size, 0);
  const big = new Map();
  for (let i = 0; i < 320; i++) big.set(`id${String(i).padStart(9, "0")}`, 1);
  const kept = core.parseLyricsOffsets(core.serializeLyricsOffsets(big));
  assert.equal(kept.size, 300);
  assert.ok(kept.has("id000000319") && !kept.has("id000000000"));
});

test("isRetryableStatus", () => {
  [0, 408, 429, 500, 502, 503].forEach((s) =>
    assert.equal(core.isRetryableStatus(s), true, String(s)),
  );
  [200, 400, 403, 404].forEach((s) =>
    assert.equal(core.isRetryableStatus(s), false, String(s)),
  );
});

test("isSameSongName tolerates case, accents and extra words", () => {
  assert.equal(core.isSameSongName("24K Magic", "24k magic"), true);
  assert.equal(core.isSameSongName("Café", "CAFE"), true);
  assert.equal(
    core.isSameSongName("24K Magic (Radio Edit)", "24K Magic"),
    true,
  );
  assert.equal(core.isSameSongName("Uptown Funk", "24K Magic"), false);
  assert.equal(core.isSameSongName("Magic", "24K Magician"), false);
  assert.equal(core.isSameSongName("", "x"), false);
});

test("mergeLyricsResults dedupes and keeps only the wanted song", () => {
  const a = [
    { id: 1, trackName: "24K Magic", duration: 226 },
    { id: 2, trackName: "Finesse", duration: 190 },
  ];
  const b = [
    { id: 1, trackName: "24K Magic", duration: 226 },
    { id: 3, trackName: "24K Magic (Live)", duration: 260 },
    null,
  ];
  assert.deepEqual(
    core.mergeLyricsResults([a, b], "24K Magic").map((r) => r.id),
    [1, 3],
  );
  assert.deepEqual(
    core.mergeLyricsResults([a, b]).map((r) => r.id),
    [1, 2, 3],
  );
  assert.deepEqual(core.mergeLyricsResults(null), []);
});

test("merged results let pickLyricsMatch find the version matching the video", () => {
  const byArtist = [
    { id: 1, trackName: "Song", duration: 200, syncedLyrics: "[00:01.00]a" },
  ];
  const byQuery = [
    { id: 2, trackName: "Song", duration: 231, syncedLyrics: "[00:01.00]a" },
  ];
  const merged = core.mergeLyricsResults([byArtist, byQuery], "Song");
  assert.equal(core.pickLyricsMatch(merged, 230).id, 2);
});

test("lyricsLengthGap", () => {
  assert.equal(core.lyricsLengthGap({ duration: 226 }, 240.04), 14);
  assert.equal(core.lyricsLengthGap({ duration: 226 }, 220), -6);
  assert.equal(core.lyricsLengthGap({ duration: 0 }, 220), 0);
  assert.equal(core.lyricsLengthGap(null, 220), 0);
  assert.equal(core.lyricsLengthGap({ duration: 200 }, 0), 0);
});

test("tapSyncOffset lines the tapped line up with now", () => {
  // Line at 12s heard at 27.4s (0.4s reaction) -> lyrics 15s later.
  assert.equal(core.tapSyncOffset(27.4, 12), 15);
  assert.equal(core.tapSyncOffset(5, 10, 0), -5);
  assert.equal(core.tapSyncOffset(500, 1), core.MAX_LYRICS_OFFSET);
  assert.equal(core.tapSyncOffset(0, 500), -core.MAX_LYRICS_OFFSET);
  assert.equal(core.tapSyncOffset(NaN, 1), 0);
});

test("artSearchQuery needs a song and an artist", () => {
  assert.deepEqual(
    core.artSearchQuery("24K MAGIC (OFFICIAL VIDEO)", "BRUNO MARS"),
    {
      track: "24K MAGIC",
      artist: "BRUNO MARS",
    },
  );
  assert.equal(core.artSearchQuery("SOME SONG", ""), null);
  assert.equal(core.artSearchQuery("", "X"), null);
});

test("upscaleItunesArt", () => {
  assert.equal(
    core.upscaleItunesArt(
      "https://is1-ssl.mzstatic.com/image/thumb/Music/a/b/c.jpg/100x100bb.jpg",
    ),
    "https://is1-ssl.mzstatic.com/image/thumb/Music/a/b/c.jpg/600x600bb.jpg",
  );
  assert.equal(core.upscaleItunesArt("http://x/100x100bb.jpg"), "");
  assert.equal(core.upscaleItunesArt(null), "");
});

test("pickItunesArt only accepts the same song by the same artist", () => {
  const q = { track: "24K MAGIC", artist: "BRUNO MARS" };
  const art = (n) =>
    `https://is1-ssl.mzstatic.com/image/thumb/${n}/100x100bb.jpg`;
  const reply = {
    results: [
      {
        kind: "song",
        trackName: "24K Magic",
        artistName: "Karaoke Hits Band",
        collectionName: "Karaoke",
        artworkUrl100: art("k"),
      },
      {
        kind: "song",
        trackName: "Finesse",
        artistName: "Bruno Mars",
        artworkUrl100: art("f"),
      },
      {
        kind: "music-video",
        trackName: "24K Magic",
        artistName: "Bruno Mars",
        artworkUrl100: art("v"),
      },
      {
        kind: "song",
        trackName: "24K Magic",
        artistName: "Bruno Mars",
        collectionName: "24K Magic",
        artworkUrl100: art("ok"),
      },
    ],
  };
  assert.equal(
    core.pickItunesArt(reply, q),
    art("ok").replace("100x100", "600x600"),
  );
  assert.equal(core.pickItunesArt({ results: [reply.results[1]] }, q), "");
  assert.equal(core.pickItunesArt(null, q), "");
  assert.equal(core.pickItunesArt(reply, null), "");
  // "feat." credits on the store side still match
  assert.notEqual(
    core.pickItunesArt(
      {
        results: [
          {
            kind: "song",
            trackName: "Uptown Funk (feat. Bruno Mars)",
            artistName: "Mark Ronson",
            artworkUrl100: art("u"),
          },
        ],
      },
      { track: "UPTOWN FUNK", artist: "MARK RONSON" },
    ),
    "",
  );
});

test("pickDeezerArt", () => {
  const q = { track: "BOHEMIAN RHAPSODY", artist: "QUEEN" };
  const reply = {
    data: [
      {
        title: "Bohemian Rhapsody",
        artist: { name: "The Karaoke Channel" },
        album: { title: "Karaoke", cover_xl: "https://cdn/k.jpg" },
      },
      {
        title: "Bohemian Rhapsody (Remastered 2011)",
        title_short: "Bohemian Rhapsody",
        artist: { name: "Queen" },
        album: { title: "A Night at the Opera", cover_xl: "https://cdn/q.jpg" },
      },
    ],
  };
  assert.equal(core.pickDeezerArt(reply, q), "https://cdn/q.jpg");
  assert.equal(core.pickDeezerArt({ error: { code: 4 } }, q), "");
  assert.equal(
    core.pickDeezerArt(
      {
        data: [
          {
            title: "Bohemian Rhapsody",
            artist: { name: "Queen" },
            album: { cover_xl: "http://insecure" },
          },
        ],
      },
      q,
    ),
    "",
  );
});

test("art cache round-trips, retries old misses and caps size", () => {
  const now = 10 * 24 * 3600 * 1000;
  const m = core.parseArtCache(
    JSON.stringify({
      aaaaaaaaaaa: { u: "https://a/x.jpg", t: 1 },
      bbbbbbbbbbb: { u: "", t: now - 1000 },
      ccccccccccc: { u: "", t: 1 },
      ddddddddddd: { u: "javascript:alert(1)", t: 1 },
      "bad id": { u: "https://a/y.jpg", t: 1 },
      eeeeeeeeeee: "x",
    }),
    now,
  );
  assert.deepEqual([...m.keys()], ["aaaaaaaaaaa", "bbbbbbbbbbb"]);
  assert.deepEqual(
    [...core.parseArtCache(core.serializeArtCache(m), now).entries()],
    [...m.entries()],
  );
  assert.equal(core.parseArtCache("{nope").size, 0);
  const big = new Map();
  for (let i = 0; i < 520; i++)
    big.set(`id${String(i).padStart(9, "0")}`, {
      u: "https://a/b.jpg",
      t: now,
    });
  const kept = core.parseArtCache(core.serializeArtCache(big), now);
  assert.equal(kept.size, 500);
  assert.ok(kept.has("id000000519") && !kept.has("id000000000"));
});

test("share links round-trip the queue", () => {
  const ids = ["UqyT8IEBkvY", "OPf0YbXqDm0", "fJ9rUzIMcZQ"];
  const link = core.buildShareLink(
    "https://demz07.github.io/pocket-mp3-player/",
    ids,
  );
  assert.equal(
    link,
    "https://demz07.github.io/pocket-mp3-player/#share=1.UqyT8IEBkvYOPf0YbXqDm0fJ9rUzIMcZQ",
  );
  assert.deepEqual(core.parseShareLink(link), ids);
  // old hash/query on the base address is dropped
  assert.equal(
    core.buildShareLink(
      "https://x.io/p/index.html?a=1#share=1.zzzzzzzzzzz",
      ids,
    ),
    "https://x.io/p/index.html#share=1.UqyT8IEBkvYOPf0YbXqDm0fJ9rUzIMcZQ",
  );
  assert.equal(core.buildShareLink("https://x.io/", []), "");
  assert.equal(core.buildShareLink("https://x.io/", ["bad"]), "");
});

test("share links survive messenger junk and bad input", () => {
  const ids = ["UqyT8IEBkvY", "OPf0YbXqDm0"];
  const link = core.buildShareLink("https://x.io/", ids);
  assert.deepEqual(core.parseShareLink(`${link}&fbclid=IwAR0abc`), ids);
  assert.deepEqual(core.parseShareLink(`check this: ${link} !!`), ids);
  assert.deepEqual(
    core.parseShareLink("https://x.io/#share=1.UqyT8IEBkvYUqyT8IEBkvYabc"),
    ["UqyT8IEBkvY"],
  );
  assert.deepEqual(
    core.parseShareLink("https://x.io/#share=9.UqyT8IEBkvY"),
    [],
  );
  assert.deepEqual(core.parseShareLink("https://x.io/#nothing"), []);
  assert.deepEqual(core.parseShareLink(null), []);
});

test("share links cap at MAX_SHARED_TRACKS and dedupe", () => {
  const many = [];
  for (let i = 0; i < 520; i++) many.push(`id${String(i).padStart(9, "0")}`);
  const back = core.parseShareLink(
    core.buildShareLink("https://x.io/", many.concat(many)),
  );
  assert.equal(back.length, core.MAX_SHARED_TRACKS);
  assert.equal(back[0], "id000000000");
});

test("parseBulkInput accepts a pasted share link", () => {
  const link = core.buildShareLink(
    "https://demz07.github.io/pocket-mp3-player/",
    ["UqyT8IEBkvY", "OPf0YbXqDm0"],
  );
  assert.deepEqual(parseBulkInput(`${link} https://youtu.be/fJ9rUzIMcZQ`), {
    videoIds: ["UqyT8IEBkvY", "OPf0YbXqDm0", "fJ9rUzIMcZQ"],
    playlists: [],
  });
});

test("lyrics identity rejects other artists and live/remix/cover versions", () => {
  const songs = [
    { id: 1, trackName: "Song", artistName: "Singer" },
    { id: 2, trackName: "Song", artistName: "Other Singer" },
    { id: 3, trackName: "Song (Live)", artistName: "Singer" },
    { id: 4, trackName: "Song (Remix)", artistName: "Singer" },
    { id: 5, trackName: "Wrong title", artistName: "Singer" },
  ];
  assert.deepEqual(
    core
      .filterLyricsMatches(songs, "Song (Official Video)", "Singer - Topic")
      .map((s) => s.id),
    [1],
  );
  assert.deepEqual(
    core.filterLyricsMatches(songs, "Song (Live)", "Singer").map((s) => s.id),
    [3],
  );
  assert.equal(
    core.filterLyricsMatches(
      [{ trackName: "Despacito", artistName: "Luis Fonsi" }],
      "Despacito",
      "LuisFonsiVEVO",
    ).length,
    1,
  );
});

test("strict lyric duration matching does not treat missing lengths as exact matches", () => {
  assert.equal(
    core.pickLyricsMatch([{ syncedLyrics: "[00:01]x" }], 180, 15),
    null,
  );
  assert.equal(
    core.pickLyricsMatch(
      [{ duration: 220, syncedLyrics: "[00:01]x" }],
      180,
      15,
    ),
    null,
  );
});

test("lyric identity does not confuse longer song names by the same artist", () => {
  assert.equal(
    core.filterLyricsMatches(
      [{ trackName: "My Song", artistName: "Singer" }],
      "Song",
      "Singer",
    ).length,
    0,
  );
  assert.equal(
    core.filterLyricsMatches(
      [{ trackName: "Song (Radio Edit)", artistName: "Singer" }],
      "Song",
      "Singer",
    ).length,
    1,
  );
  assert.deepEqual(core.parseLRC("[00:60.00]Bad stamp\n[00:05.00]Valid"), [
    { time: 5, text: "Valid" },
  ]);
});

test("malformed timestamp text is not preferred over valid plain or timed lyrics", () => {
  const bad = { id: 1, duration: 180, syncedLyrics: "[00:99]not valid" };
  const plain = { id: 2, duration: 180, plainLyrics: "Real words" };
  assert.equal(core.pickLyricsMatch([bad, plain], 180, 15).id, 2);
  assert.equal(core.pickLyricsMatch([bad], 180, 15), null);
});


test("album artwork rejects live/remix variants of a studio recording", () => {
  const q = { track: "Song", artist: "Artist" };
  const wrong = {kind:"song",trackName:"Song (Live)",artistName:"Artist",artworkUrl100:"https://cover.example/live/100x100bb.jpg"};
  assert.equal(core.pickItunesArt({results:[wrong]}, q), "");
  assert.ok(core.pickItunesArt({results:[wrong]}, {track:"Song (Live)",artist:"Artist"}));
  assert.equal(core.pickDeezerArt({data:[{title:"Song (Remix)",title_short:"Song",artist:{name:"Artist"},album:{cover_xl:"https://cover.example/remix.jpg"}}]}, q), "");
});
