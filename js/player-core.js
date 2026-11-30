/* =========================================================
     Y2K POCKET MP3 — PURE CORE LOGIC
     DOM-free helpers shared by index.html (as browser globals)
     and the Node test suite (as a CommonJS module).
   ========================================================= */
(function (root) {
  "use strict";

  const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
  const LIST_ID_RE = /^(?:PL|RD|OLAK5uy_|UU|FL)[a-zA-Z0-9_-]{10,}$/;

  function isVideoId(value) {
    return typeof value === "string" && VIDEO_ID_RE.test(value);
  }

  /* A bare 11-char token is only treated as a video ID when it doesn't look
     like an ordinary word (e.g. "information", "interesting"). Real IDs are
     random base64 and almost always contain a digit, uppercase letter, "-" or "_". */
  function looksLikeBareVideoId(token) {
    return isVideoId(token) && !/^[a-z]+$/.test(token);
  }

  function extractSeedFromMixId(listId) {
    if (!listId) return null;
    const prefixes = ["RDAMVM", "RDCMUC", "RDGMEM", "RDMM", "RDEM", "RD"];
    for (const p of prefixes) {
      if (listId.startsWith(p)) {
        const candidate = listId.slice(p.length);
        if (isVideoId(candidate)) {
          return candidate;
        }
      }
    }
    return null;
  }

  /* ---------- Shareable queue links ----------
     A queue travels inside the link itself (no server):
       https://.../pocket-mp3-player/#share=1.<id><id><id>...
     "1." is the format version; video IDs are always 11 characters, so
     they are simply written one after another. */
  const SHARE_VERSION = "1";
  const MAX_SHARED_TRACKS = 500;
  const SHARE_RE = /[#?&]share=(\d+)\.([A-Za-z0-9_-]+)/;

  function encodeShareIds(ids) {
    const seen = new Set();
    const list = [];
    (Array.isArray(ids) ? ids : []).forEach((id) => {
      if (isVideoId(id) && !seen.has(id) && list.length < MAX_SHARED_TRACKS) {
        seen.add(id);
        list.push(id);
      }
    });
    return list.length ? `${SHARE_VERSION}.${list.join("")}` : "";
  }

  function decodeShareIds(version, body) {
    if (String(version) !== SHARE_VERSION) return [];
    const text = String(body || "");
    const seen = new Set();
    const out = [];
    for (
      let i = 0;
      i + 11 <= text.length && out.length < MAX_SHARED_TRACKS;
      i += 11
    ) {
      const id = text.slice(i, i + 11);
      if (isVideoId(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  }

  /* Video IDs from a share link anywhere in `text` ([] if none). */
  function parseShareLink(text) {
    const m = String(text || "").match(SHARE_RE);
    return m ? decodeShareIds(m[1], m[2]) : [];
  }

  /* Link for `ids`, based on the player's own address `base` (any old
     #hash / ?query dropped). "" when there is nothing to share. */
  function buildShareLink(base, ids) {
    const payload = encodeShareIds(ids);
    if (!payload) return "";
    const clean = String(base || "").replace(/[?#].*$/, "");
    return `${clean}#share=${payload}`;
  }

  /* Parses pasted text into unique video IDs and playlist/mix IDs.
     URLs are always honoured. Bare IDs are only accepted when the paste is a
     clean list (every token is a URL or an ID), so free text such as
     "check this out <url> really interesting" doesn't add bogus tracks. */
  function parseBulkInput(rawText) {
    if (!rawText) return { videoIds: [], playlists: [] };
    const videoIds = [];
    const playlists = [];
    const seenVideos = new Set();
    const seenLists = new Set();
    const bareVideoIds = [];
    const bareLists = [];
    let hasNoise = false;

    const addVideo = (id) => {
      if (!seenVideos.has(id)) {
        seenVideos.add(id);
        videoIds.push(id);
      }
    };
    const addList = (listId, seedId) => {
      if (!seenLists.has(listId)) {
        seenLists.add(listId);
        playlists.push({ listId, seedId });
      }
    };

    const tokens = String(rawText)
      .split(/[\s,\n\r"'<>]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    for (const token of tokens) {
      if (SHARE_RE.test(token)) {
        // A shared Y2K MP3 queue link.
        parseShareLink(token).forEach(addVideo);
        continue;
      }
      const listMatch = token.match(/[?&]list=([a-zA-Z0-9_-]+)/);
      const vMatch = token.match(
        /(?:[?&]v=|youtu\.be\/|shorts\/|embed\/|live\/)([a-zA-Z0-9_-]{11})/,
      );

      if (listMatch) {
        const listId = listMatch[1];
        addList(listId, vMatch ? vMatch[1] : extractSeedFromMixId(listId));
        if (vMatch) addVideo(vMatch[1]);
        continue;
      }

      if (vMatch) {
        addVideo(vMatch[1]);
        continue;
      }

      if (LIST_ID_RE.test(token)) {
        bareLists.push(token);
      } else if (looksLikeBareVideoId(token)) {
        bareVideoIds.push(token);
      } else {
        hasNoise = true;
      }
    }

    if (!hasNoise) {
      bareVideoIds.forEach(addVideo);
      bareLists.forEach((listId) =>
        addList(listId, extractSeedFromMixId(listId)),
      );
    }

    return { videoIds, playlists };
  }

  /* Heuristic used by the global paste-anywhere handler. */
  function looksLikeYouTubePaste(text) {
    if (!text) return false;
    const trimmed = String(text).trim();
    return (
      /youtu\.?be/i.test(trimmed) ||
      /[?&]list=/.test(trimmed) ||
      looksLikeBareVideoId(trimmed)
    );
  }

  /* Splits a YouTube title like "Artist - Song (Official Video)" into parts. */
  function parseTrackTitle(rawTitle, authorName) {
    const clean = (s) =>
      s
        .replace(/\(Official.*?\)|\[Official.*?\]/gi, "")
        .trim()
        .toUpperCase();
    const title = String(rawTitle || "");
    if (title.includes(" - ")) {
      const parts = title.split(" - ");
      return {
        artist: parts[0].trim().toUpperCase(),
        title: clean(parts.slice(1).join(" - ")),
      };
    }
    return {
      artist: String(authorName || "YOUTUBE").toUpperCase(),
      title: clean(title),
    };
  }

  function formatTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function shadeHex(color, percent) {
    const num = parseInt(String(color).replace("#", ""), 16);
    const amt = Math.round(2.55 * percent);
    const clamp = (v) => Math.max(0, Math.min(255, v));
    const R = clamp((num >> 16) + amt);
    const G = clamp(((num >> 8) & 0x00ff) + amt);
    const B = clamp((num & 0x0000ff) + amt);
    return (
      "#" + (0x1000000 + R * 0x10000 + G * 0x100 + B).toString(16).slice(1)
    );
  }

  /* Where the "current track" pointer should land after removing a row.
     - removed above current  -> shift up by one (same song stays selected)
     - removed the current one -> the next song slides into its slot
       (or the new last song if the removed one was last)
     - removed below current  -> unchanged */
  function indexAfterRemoval(currentIndex, removedIndex, newLength) {
    if (newLength <= 0) return 0;
    if (removedIndex < currentIndex) return currentIndex - 1;
    if (removedIndex === currentIndex) {
      return Math.min(currentIndex, newLength - 1);
    }
    return currentIndex;
  }

  function nextIndex(currentIndex, length, shuffle, random) {
    if (length <= 0) return 0;
    if (shuffle && length > 1) {
      const rand = random || Math.random;
      // Pick uniformly among the other tracks (never the current one).
      const offset = 1 + Math.floor(rand() * (length - 1));
      return (currentIndex + offset) % length;
    }
    return (currentIndex + 1) % length;
  }

  function prevIndex(currentIndex, length) {
    if (length <= 0) return 0;
    return (currentIndex - 1 + length) % length;
  }

  /* Next index in queue order, skipping tracks for which isPlayable(i) is
     false (e.g. embed-restricted videos). Returns -1 when nothing else in the
     queue is playable. */
  function nextPlayableIndex(currentIndex, length, isPlayable) {
    if (length <= 0) return -1;
    const ok = isPlayable || (() => true);
    for (let step = 1; step <= length; step++) {
      const idx = (currentIndex + step) % length;
      if (idx === currentIndex && step < length) continue;
      if (ok(idx)) return idx;
    }
    return -1;
  }

  function shuffled(items, random) {
    const rand = random || Math.random;
    const arr = items.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  /* "Shuffle bag": every playable track is played once, in random order,
     before any track repeats. Works on track IDs so the bag survives tracks
     being added/removed/reordered.
       ids        – current queue IDs (unique)
       currentId  – ID now playing (never picked next, unless it's the only one)
       bag        – IDs still to play this round (from the previous call)
     Returns { id, bag } where id is null if nothing is playable. */
  function pickShuffleNext(ids, currentId, bag, random, isPlayableId) {
    const ok = isPlayableId || (() => true);
    const live = new Set(ids);
    let remaining = (bag || []).filter(
      (id) => live.has(id) && id !== currentId && ok(id),
    );
    if (remaining.length === 0) {
      remaining = shuffled(
        ids.filter((id) => id !== currentId && ok(id)),
        random,
      );
    }
    if (remaining.length === 0) {
      return { id: currentId && ok(currentId) ? currentId : null, bag: [] };
    }
    return { id: remaining[0], bag: remaining.slice(1) };
  }

  /* ---------- Saved queue (localStorage) ---------- */
  const QUEUE_STORAGE_VERSION = 1;
  const MAX_SAVED_TRACKS = 500;

  function cleanLabel(value, fallback) {
    const s = typeof value === "string" ? value.trim() : "";
    return (s || fallback).slice(0, 200);
  }

  /* Only the parts needed to rebuild the queue: id, title, artist. */
  function serializeQueue(tracks, currentIndex) {
    const list = (tracks || [])
      .filter((t) => t && isVideoId(t.id))
      .slice(0, MAX_SAVED_TRACKS)
      .map((t) => ({
        id: t.id,
        title: cleanLabel(t.title, `TRACK ${t.id.slice(0, 5)}`),
        artist: cleanLabel(t.artist, "YOUTUBE"),
      }));
    const idx = Number.isInteger(currentIndex) ? currentIndex : 0;
    return JSON.stringify({
      v: QUEUE_STORAGE_VERSION,
      tracks: list,
      currentIndex: list.length
        ? Math.min(Math.max(0, idx), list.length - 1)
        : 0,
    });
  }

  /* Returns { tracks, currentIndex } or null when nothing valid is saved.
     Defensive: storage can be edited by hand or by an older version. */
  function parseSavedQueue(raw) {
    if (typeof raw !== "string" || !raw) return null;
    let data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      return null;
    }
    if (!data || typeof data !== "object" || !Array.isArray(data.tracks)) {
      return null;
    }
    const seen = new Set();
    const tracks = [];
    for (const t of data.tracks) {
      if (!t || !isVideoId(t.id) || seen.has(t.id)) continue;
      seen.add(t.id);
      tracks.push({
        id: t.id,
        title: cleanLabel(t.title, `TRACK ${t.id.slice(0, 5)}`),
        artist: cleanLabel(t.artist, "YOUTUBE"),
      });
      if (tracks.length >= MAX_SAVED_TRACKS) break;
    }
    let currentIndex = Number.isInteger(data.currentIndex)
      ? data.currentIndex
      : 0;
    if (currentIndex < 0 || currentIndex >= tracks.length) currentIndex = 0;
    return { tracks, currentIndex };
  }

  /* Tracks still showing a placeholder name need their title looked up. */
  function needsMetadata(track) {
    return (
      !!track &&
      (String(track.title || "").startsWith("TRACK ") ||
        String(track.artist || "").startsWith("LOADING"))
    );
  }

  /* ---------- Queue search ---------- */
  const COMBINING_MARKS = /[\u0300-\u036f]/g;

  /* Case- and accent-insensitive copy of text, plus where each folded
     character came from in the original (so matches can be highlighted). */
  function foldText(text) {
    const src = String(text == null ? "" : text);
    let folded = "";
    const starts = [];
    const ends = [];
    let i = 0;
    for (const ch of src) {
      const f = ch.normalize("NFD").replace(COMBINING_MARKS, "").toLowerCase();
      for (let k = 0; k < f.length; k++) {
        starts.push(i);
        ends.push(i + ch.length);
      }
      folded += f;
      i += ch.length;
    }
    return { folded, starts, ends };
  }

  function searchTerms(query) {
    return foldText(query).folded.split(/\s+/).filter(Boolean);
  }

  /* Indices of tracks whose artist/title/ID contain every word of the query
     (any order). An empty query matches everything. */
  function filterTrackIndices(tracks, query) {
    const list = tracks || [];
    const terms = searchTerms(query);
    const out = [];
    list.forEach((t, i) => {
      if (!t) return;
      if (terms.length) {
        const hay = foldText(
          `${t.artist || ""} ${t.title || ""} ${t.id || ""}`,
        ).folded;
        if (!terms.every((term) => hay.includes(term))) return;
      }
      out.push(i);
    });
    return out;
  }

  /* [start, end) ranges in `text` matching any query word, merged and sorted. */
  function matchRanges(text, query) {
    const terms = searchTerms(query);
    if (!terms.length) return [];
    const { folded, starts, ends } = foldText(text);
    const ranges = [];
    terms.forEach((term) => {
      let at = folded.indexOf(term);
      while (at !== -1) {
        ranges.push([starts[at], ends[at + term.length - 1]]);
        at = folded.indexOf(term, at + term.length);
      }
    });
    ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged = [];
    ranges.forEach((r) => {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push([r[0], r[1]]);
    });
    return merged;
  }

  /* ---------- Import progress ---------- */

  /* Turns a failed oEmbed lookup into a verdict about the video:
       "blocked" - exists but the owner disabled embedding / it's private
       "missing" - deleted, never existed or bad ID
       null      - can't tell (network error, rate limit, proxy down...) */
  function classifyMetaFailure(httpStatus, errorText) {
    let status = Number(httpStatus) || 0;
    const text = String(errorText || "");
    if (!status) {
      const m = text.match(/\b(4\d\d)\b/);
      if (m) status = Number(m[1]);
    }
    if (status === 401 || status === 403) return "blocked";
    if (status === 400 || status === 404) return "missing";
    if (/unauthori[sz]ed|forbidden|embedding/i.test(text)) return "blocked";
    if (/not found|unavailable|private/i.test(text)) return "missing";
    return null;
  }

  /* Everything the progress panel shows, derived from the import counters. */
  function importProgressView(job) {
    const j = Object.assign(
      {
        expected: 0,
        ok: 0,
        blocked: 0,
        missing: 0,
        unknown: 0,
        duplicates: 0,
        removed: 0,
        playlistsPending: 0,
        playlistsFailed: 0,
        finished: false,
      },
      job,
    );
    const bad = j.blocked + j.missing;
    const checked = j.ok + bad + j.unknown;
    const expected = Math.max(j.expected, checked);
    const pct = (n) => (expected ? Math.round((n / expected) * 1000) / 10 : 0);
    const finding = !j.finished && j.playlistsPending > 0;
    const songs = (n) => (n === 1 ? "1 SONG" : `${n} SONGS`);

    let label;
    let lcd;
    let tone;
    if (!j.finished) {
      tone = "busy";
      if (finding && expected === 0) {
        label = "OPENING PLAYLIST...";
        lcd = "OPENING PLAYLIST...";
      } else {
        label = finding
          ? "CHECKING + OPENING PLAYLIST..."
          : "CHECKING SONGS...";
        lcd = `ADDING ${checked}/${expected}`;
      }
    } else if (expected === 0) {
      if (j.playlistsFailed) {
        label = "COULDN'T OPEN PLAYLIST";
        tone = "bad";
      } else if (j.duplicates) {
        label = "ALREADY IN QUEUE";
        tone = "warn";
      } else {
        label = "NOTHING ADDED";
        tone = "warn";
      }
      lcd = label;
    } else if (bad === 0 && j.unknown === 0) {
      tone = j.playlistsFailed ? "warn" : "ok";
      label =
        expected === 1 ? "SONG ADDED OK" : `ALL ${expected} SONGS ADDED OK`;
      lcd = `+${expected} ADDED OK`;
    } else if (bad === 0) {
      tone = "warn";
      label = `${songs(expected)} ADDED - ${j.unknown} NOT CHECKED`;
      lcd = `+${expected} TRACKS QUEUED`;
    } else {
      tone = bad === expected ? "bad" : "warn";
      label =
        bad === expected
          ? `${bad === 1 ? "SONG" : `ALL ${bad}`} CAN'T PLAY`
          : `${expected - bad} OK - ${bad} CAN'T PLAY`;
      lcd = `${bad} CAN'T PLAY`;
    }

    const chips = [];
    if (j.ok) chips.push({ kind: "ok", text: `${j.ok} OK` });
    if (bad) chips.push({ kind: "bad", text: `${bad} CAN'T PLAY` });
    if (j.unknown)
      chips.push({ kind: "unknown", text: `${j.unknown} NOT CHECKED` });
    if (j.duplicates) {
      chips.push({ kind: "dup", text: `${j.duplicates} ALREADY IN QUEUE` });
    }
    if (j.removed) chips.push({ kind: "dup", text: `${j.removed} REMOVED` });
    if (j.playlistsFailed) {
      chips.push({
        kind: "bad",
        text:
          j.playlistsFailed === 1
            ? "1 PLAYLIST FAILED"
            : `${j.playlistsFailed} PLAYLISTS FAILED`,
      });
    }

    return {
      percent: j.finished ? 100 : pct(checked),
      segments: { ok: pct(j.ok), bad: pct(bad), unknown: pct(j.unknown) },
      busy: finding,
      count: expected ? `${checked}/${expected}` : "",
      label,
      lcd,
      tone,
      chips,
    };
  }

  /* ---------- Lyrics ---------- */
  const TITLE_NOISE =
    /official|video|audio|lyrics?|letra|visuali[sz]er|\bmv\b|\bm\/v\b|\bhd\b|\bhq\b|4k|remaster|explicit|clean|color coded|full song/i;

  /* Turns a YouTube-style title/channel into what a lyrics database expects:
     "MARK RONSON FT. BRUNO MARS" + "UPTOWN FUNK (OFFICIAL VIDEO)"
       -> { artist: "MARK RONSON", track: "UPTOWN FUNK" } */
  function cleanLyricsQuery(title, artist) {
    let t = String(title || "");
    let a = String(artist || "");
    // Drop "(Official Video)", "[Lyrics]", "(HD)"... but keep "(Remix)" etc.
    t = t.replace(/[([{【]([^)\]}】]*)[)\]}】]/g, (m, inner) =>
      TITLE_NOISE.test(inner) || /^\s*(ft|feat)\b/i.test(inner) ? " " : m,
    );
    t = t.split(/\s[|｜]\s/)[0];
    const feat = /\s+(?:ft\.?|feat\.?|featuring|with)\s+.*$/i;
    t = t.replace(feat, "");
    a = a.replace(feat, "");
    a = a.replace(/vevo$/i, "").replace(/\s*-\s*topic$/i, "");
    if (/^(youtube|loading.*)$/i.test(a.trim())) a = "";
    const tidy = (s) =>
      s
        .replace(/\.mp3$/i, "")
        .replace(/["“”]/g, "")
        .replace(/\s+/g, " ")
        .replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, "")
        .trim();
    return { track: tidy(t), artist: tidy(a) };
  }

  /* LRC text -> [{ time (seconds), text }] sorted by time. Handles several
     stamps on one line, [offset:±ms] and skips [ar:] / [ti:] tags. */
  function parseLRC(lrc) {
    const lines = [];
    let offset = 0;
    String(lrc || "")
      .split(/\r?\n/)
      .forEach((raw) => {
        const off = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
        if (off) {
          offset = Number(off[1]) / 1000;
          return;
        }
        const stamp = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;
        const times = [];
        let m;
        let last = 0;
        while ((m = stamp.exec(raw)) !== null) {
          const seconds = Number(m[2].replace(":", "."));
          last = stamp.lastIndex;
          if (seconds >= 60) continue;
          times.push(Number(m[1]) * 60 + seconds);
        }
        if (!times.length) return;
        const text = raw.slice(last).trim();
        times.forEach((time) => lines.push({ time, text }));
      });
    lines.sort((x, y) => x.time - y.time);
    // A positive [offset] means the lyrics should appear earlier.
    if (offset) lines.forEach((l) => (l.time = Math.max(0, l.time - offset)));
    return lines;
  }

  /* Index of the line being sung at `time` (-1 before the first line). */
  function lyricIndexAt(lines, time) {
    if (!lines || !lines.length || !(time >= lines[0].time)) return -1;
    let lo = 0;
    let hi = lines.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lines[mid].time <= time) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /* Best LRCLIB result: synced lyrics first, then closest length to the
     video. `maxDiff` (seconds) drops versions too far from the video length;
     use it when the search wasn't narrowed down by artist. */
  function pickLyricsMatch(results, duration, maxDiff = Infinity) {
    const timed = (r) =>
      typeof r.syncedLyrics === "string" && parseLRC(r.syncedLyrics).length > 0;
    const list = (Array.isArray(results) ? results : []).filter(
      (r) =>
        r &&
        (timed(r) ||
          (typeof r.plainLyrics === "string" && r.plainLyrics.trim()) ||
          r.instrumental === true),
    );
    if (!list.length) return null;
    const d = Number(duration) || 0;
    const diff = (r) => (d && r.duration ? Math.abs(r.duration - d) : 0);
    const usable = list.filter(
      (r) =>
        (!d ||
          !Number.isFinite(maxDiff) ||
          (Number.isFinite(Number(r.duration)) && Number(r.duration) > 0)) &&
        diff(r) <= maxDiff,
    );
    if (!usable.length) return null;
    // Synced beats plain unless the synced one is a much longer/shorter cut.
    const score = (r) => (timed(r) ? 0 : 20) + Math.min(diff(r), 999);
    return usable.reduce((best, r) => (score(r) < score(best) ? r : best));
  }

  /* Same song name? Accent/case/punctuation-insensitive, and tolerant of
     extra words on either side ("24K Magic" vs "24K Magic (Radio Edit)"). */
  function isSameSongName(a, b) {
    const norm = (s) =>
      foldText(s)
        .folded.replace(/[^a-z0-9\u0080-\uffff]+/g, " ")
        .trim();
    const x = norm(a);
    const y = norm(b);
    if (!x || !y) return false;
    return (
      x === y || ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `)
    );
  }

  /* Combines several LRCLIB result lists into one, without duplicates and
     (optionally) only results for the wanted song name. */
  function mergeLyricsResults(lists, trackName) {
    const seen = new Set();
    const out = [];
    (Array.isArray(lists) ? lists : []).forEach((list) => {
      (Array.isArray(list) ? list : []).forEach((r) => {
        if (!r || typeof r !== "object") return;
        const key =
          r.id != null
            ? `id:${r.id}`
            : `${r.artistName}|${r.trackName}|${r.duration}`;
        if (seen.has(key)) return;
        if (trackName && !isSameSongName(r.trackName, trackName)) return;
        seen.add(key);
        out.push(r);
      });
    });
    return out;
  }

  /* A search endpoint is not an identity guarantee: reject other artists,
     covers/live/remix variants, and unrelated titles even if lengths match. */
  function filterLyricsMatches(results, title, artist) {
    const query = cleanLyricsQuery(title, artist);
    const compact = (value) =>
      foldText(String(value || "")).folded.replace(
        /[^a-z0-9\u0080-\uffff]/g,
        "",
      );
    const versions = (value) =>
      [
        ...new Set(
          foldText(value).folded.match(
            /\b(?:live|remix|acoustic|instrumental|karaoke|cover|nightcore|slowed|sped\s+up)\b/g,
          ) || [],
        ),
      ]
        .sort()
        .join("|");
    const artists = (value) =>
      String(value)
        .split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bfeaturing\b|\s+x\s+)\s*/i)
        .map(compact)
        .filter((v) => v.length > 2);
    const canonicalTitle = (value) =>
      compact(
        cleanLyricsQuery(value, "").track.replace(
          /\b(?:radio edit|album version|single version|original mix)\b/gi,
          "",
        ),
      );
    const wantedArtists = artists(query.artist);
    return (Array.isArray(results) ? results : []).filter((result) => {
      if (!result || !isSameSongName(result.trackName, query.track))
        return false;
      if (versions(result.trackName) !== versions(query.track)) return false;
      if (canonicalTitle(result.trackName) !== canonicalTitle(query.track))
        return false;
      if (!query.artist) return true; // Caller must require a known, close duration.
      const foundArtist = cleanLyricsQuery("", result.artistName).artist;
      return (
        compact(foundArtist) === compact(query.artist) ||
        artists(foundArtist).some((a) => wantedArtists.includes(a))
      );
    });
  }

  /* Seconds the video runs longer (+) or shorter (-) than the lyrics'
     version; 0 when either length is unknown. */
  function lyricsLengthGap(match, videoDuration) {
    const v = Number(videoDuration) || 0;
    const l = match ? Number(match.duration) || 0 : 0;
    if (!v || !l) return 0;
    return Math.round((v - l) * 10) / 10;
  }

  /* "Tap the line you hear": the offset that makes `lineTime` line up with
     the moment of the tap (minus a typical reaction delay). */
  const MAX_LYRICS_OFFSET = 90;
  function tapSyncOffset(currentTime, lineTime, reaction = 0.4) {
    const v = Number(currentTime) - Number(reaction || 0) - Number(lineTime);
    if (!Number.isFinite(v)) return 0;
    return Math.max(
      -MAX_LYRICS_OFFSET,
      Math.min(MAX_LYRICS_OFFSET, Math.round(v * 10) / 10),
    );
  }

  /* ---------- Official album art (iTunes / Deezer) ---------- */

  /* What to search for, from a YouTube-style title/channel. No artist ->
     no search (a title alone too often finds someone else's cover). */
  function artSearchQuery(title, artist) {
    const q = cleanLyricsQuery(title, artist);
    if (!q.track || !q.artist) return null;
    return q;
  }

  const ART_NOISE =
    /karaoke|tribute|instrumental version|made famous|cover version|in the style of/i;

  /* iTunes "100x100bb" artwork URL -> the same image at `size` px. */
  function upscaleItunesArt(url, size = 600) {
    const u = String(url || "");
    if (!/^https:\/\//.test(u)) return "";
    return u.replace(
      /\/\d+x\d+(bb)?(-\d+)?\.(jpg|png|webp)$/i,
      `/${size}x${size}bb.jpg`,
    );
  }

  function sameArtVersion(a, b) {
    const version = value => [...new Set(foldText(value).folded.match(/\b(?:live|remix|acoustic|instrumental|karaoke|cover|nightcore|slowed|sped\s+up)\b/g) || [])].sort().join("|");
    return version(a) === version(b);
  }

  /* Best official cover in an iTunes search reply, or "" when no result is
     clearly the same song by the same artist. */
  function pickItunesArt(reply, query) {
    if (!query) return "";
    const list = reply && Array.isArray(reply.results) ? reply.results : [];
    for (const r of list) {
      if (!r || (r.kind && r.kind !== "song")) continue;
      if (!isSameSongName(r.trackName, query.track) || !sameArtVersion(r.trackName, query.track)) continue;
      if (!isSameSongName(r.artistName, query.artist)) continue;
      if (ART_NOISE.test(`${r.artistName} ${r.collectionName || ""}`)) continue;
      const url = upscaleItunesArt(r.artworkUrl100 || r.artworkUrl60, 600);
      if (url) return url;
    }
    return "";
  }

  /* Same for a Deezer search reply. */
  function pickDeezerArt(reply, query) {
    if (!query) return "";
    const list = reply && Array.isArray(reply.data) ? reply.data : [];
    for (const r of list) {
      if (!r || !r.album) continue;
      const name = r.title_short || r.title;
      if (!isSameSongName(name, query.track) || !sameArtVersion(r.title || name, query.track)) continue;
      if (!r.artist || !isSameSongName(r.artist.name, query.artist)) continue;
      if (ART_NOISE.test(`${r.artist.name} ${r.album.title || ""}`)) continue;
      const url = r.album.cover_xl || r.album.cover_big || r.album.cover_medium;
      if (/^https:\/\//.test(url || "")) return url;
    }
    return "";
  }

  /* Saved lookups: video id -> { u: cover URL ("" = none found), t: time }.
     Misses are retried after a few days; keeps the newest MAX entries. */
  const MAX_SAVED_ART = 500;
  const ART_MISS_TTL_MS = 3 * 24 * 3600 * 1000;
  function parseArtCache(raw, now = Date.now()) {
    let data = raw;
    if (typeof raw === "string") {
      try {
        data = JSON.parse(raw);
      } catch (e) {
        data = null;
      }
    }
    const out = new Map();
    if (!data || typeof data !== "object" || Array.isArray(data)) return out;
    Object.keys(data).forEach((id) => {
      const e = data[id];
      if (!isVideoId(id) || !e || typeof e !== "object") return;
      const u = typeof e.u === "string" ? e.u : null;
      const t = Number(e.t) || 0;
      if (u === null || (u && !/^https:\/\//.test(u))) return;
      if (!u && now - t > ART_MISS_TTL_MS) return; // retry old misses
      const entry = { u, t };
      if (typeof e.q === "string") entry.q = e.q.slice(0, 500);
      if (typeof e.album === "string") entry.album = e.album.slice(0, 200);
      if (Number(e.duration) > 0) entry.duration = Math.min(Number(e.duration), 86400);
      out.set(id, entry);
    });
    while (out.size > MAX_SAVED_ART) out.delete(out.keys().next().value);
    return out;
  }
  function serializeArtCache(map) {
    const entries = [];
    (map instanceof Map ? map : new Map()).forEach((e, id) => {
      if (isVideoId(id) && e && typeof e.u === "string") {
        const entry = { u: e.u, t: Number(e.t) || 0 };
        if (typeof e.q === "string") entry.q = e.q.slice(0, 500);
        if (typeof e.album === "string") entry.album = e.album.slice(0, 200);
        if (Number(e.duration) > 0) entry.duration = Math.min(Number(e.duration), 86400);
        entries.push([id, entry]);
      }
    });
    return JSON.stringify(Object.fromEntries(entries.slice(-MAX_SAVED_ART)));
  }

  /* Lyrics display options: allowed values (first = default). */
  const LYRICS_OPTION_VALUES = {
    view: ["scroll", "focus", "karaoke"],
    size: ["m", "s", "l"],
    align: ["left", "center"],
    art: ["square", "vinyl", "hide"],
    lcd: ["on", "off"],
  };

  /* Saved options (JSON string or object) -> complete, valid options. */
  function normalizeLyricsOptions(raw) {
    let data = raw;
    if (typeof raw === "string") {
      try {
        data = JSON.parse(raw);
      } catch (e) {
        data = null;
      }
    }
    const out = {};
    Object.keys(LYRICS_OPTION_VALUES).forEach((key) => {
      const allowed = LYRICS_OPTION_VALUES[key];
      const v = data && typeof data === "object" ? data[key] : undefined;
      out[key] = allowed.includes(v) ? v : allowed[0];
    });
    return out;
  }

  /* How far (0..1) the singer is through line `idx` at `time`. A line lasts
     until the next one starts (or ~4s / the end of the song for the last). */
  function lyricLineProgress(lines, idx, time, duration) {
    if (!lines || idx < 0 || idx >= lines.length) return 0;
    const start = lines[idx].time;
    let end = idx + 1 < lines.length ? lines[idx + 1].time : start + 4;
    if (idx + 1 >= lines.length && duration > start) {
      end = Math.min(end, duration);
    }
    if (!(end > start)) return 1;
    return Math.max(0, Math.min(1, (time - start) / (end - start)));
  }

  /* Which queue index will play after the current song, so its lyrics can
     be fetched ahead of time. Mirrors nextTrack(): repeat replays the same
     song, shuffle takes the next ID in the bag, normal order skips failed
     tracks. Returns -1 when it can't be known (e.g. a fresh random pick). */
  function predictNextIndex(opts) {
    const o = opts || {};
    const ids = Array.isArray(o.ids) ? o.ids : [];
    const n = ids.length;
    const cur = Number.isInteger(o.currentIndex) ? o.currentIndex : 0;
    if (!n) return -1;
    if (o.repeat) return cur >= 0 && cur < n ? cur : -1;
    const ok = typeof o.isPlayable === "function" ? o.isPlayable : () => true;
    if (o.shuffle && n > 1) {
      const curId = ids[cur];
      const live = new Set(ids);
      const next = (o.bag || []).find(
        (id) => live.has(id) && id !== curId && ok(ids.indexOf(id)),
      );
      if (next) return ids.indexOf(next);
      const others = ids.filter((id, i) => id !== curId && ok(i));
      return others.length === 1 ? ids.indexOf(others[0]) : -1;
    }
    return nextPlayableIndex(cur, n, ok);
  }

  /* Per-video lyrics sync offsets, saved so a song you fixed once stays in
     sync next time. Keeps the most recent MAX_SAVED_OFFSETS entries. */
  const MAX_SAVED_OFFSETS = 300;
  const clampOffset = (v) =>
    Math.max(
      -MAX_LYRICS_OFFSET,
      Math.min(MAX_LYRICS_OFFSET, Math.round(Number(v) * 10) / 10),
    );

  function parseLyricsOffsets(raw) {
    let data = raw;
    if (typeof raw === "string") {
      try {
        data = JSON.parse(raw);
      } catch (e) {
        data = null;
      }
    }
    const out = new Map();
    if (!data || typeof data !== "object" || Array.isArray(data)) return out;
    Object.keys(data).forEach((id) => {
      const v = Number(data[id]);
      if (isVideoId(id) && Number.isFinite(v) && clampOffset(v) !== 0) {
        out.set(id, clampOffset(v));
      }
    });
    while (out.size > MAX_SAVED_OFFSETS) out.delete(out.keys().next().value);
    return out;
  }

  function serializeLyricsOffsets(map) {
    const entries = [];
    (map instanceof Map ? map : new Map()).forEach((v, id) => {
      if (isVideoId(id) && Number.isFinite(Number(v)) && clampOffset(v)) {
        entries.push([id, clampOffset(v)]);
      }
    });
    return JSON.stringify(
      Object.fromEntries(entries.slice(-MAX_SAVED_OFFSETS)),
    );
  }

  /* Worth retrying a lyrics request? Network failures/timeouts (status 0),
     "too many requests" and server errors are; "not found"-type answers
     aren't. */
  function isRetryableStatus(status) {
    const s = Number(status) || 0;
    return s === 0 || s === 408 || s === 425 || s === 429 || s >= 500;
  }

  const api = {
    isVideoId,
    looksLikeBareVideoId,
    extractSeedFromMixId,
    parseBulkInput,
    looksLikeYouTubePaste,
    encodeShareIds,
    parseShareLink,
    buildShareLink,
    MAX_SHARED_TRACKS,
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
    isSameSongName,
    artSearchQuery,
    upscaleItunesArt,
    pickItunesArt,
    pickDeezerArt,
    parseArtCache,
    serializeArtCache,
    mergeLyricsResults,
    filterLyricsMatches,
    lyricsLengthGap,
    tapSyncOffset,
    MAX_LYRICS_OFFSET,
    LYRICS_OPTION_VALUES,
    normalizeLyricsOptions,
    lyricLineProgress,
    predictNextIndex,
    parseLyricsOffsets,
    serializeLyricsOffsets,
    isRetryableStatus,
  };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.PlayerCore = api;
    Object.assign(root, api);
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
