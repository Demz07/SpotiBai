/* YouTube discovery for the static app. Browser CORS prevents fetching YouTube
   search directly, so use public proxies/APIs with honest failure states. */
(function (root) {
  "use strict";
  const SB = (root.SB = root.SB || {});
  const core =
    root.PlayerCore ||
    (typeof require === "function" ? require("./player-core.js") : null);
  const el = (id) => document.getElementById(id);
  const LIMIT = 20;
  let App;
  let request = null;
  let sequence = 0;
  let results = [];
  const adding = new Set();

  function videoId(item) {
    if (core.isVideoId(item.videoId)) return item.videoId;
    try {
      const url = new URL(item.url, "https://www.youtube.com");
      if (
        ![
          "www.youtube.com",
          "youtube.com",
          "m.youtube.com",
          "music.youtube.com",
          "youtu.be",
        ].includes(url.hostname)
      )
        return null;
      const id =
        url.hostname === "youtu.be"
          ? url.pathname.slice(1)
          : url.searchParams.get("v");
      return core.isVideoId(id) ? id : null;
    } catch (e) {
      return null;
    }
  }

  function normalizeResults(items) {
    const seen = new Set();
    const out = [];
    for (const item of Array.isArray(items) ? items : []) {
      if (!item || typeof item !== "object") continue;
      if (item.type && !["video", "stream"].includes(item.type)) continue;
      if (
        item.liveNow ||
        item.isLive ||
        item.upcomingEventData ||
        item.isUpcoming ||
        Number(item.lengthSeconds ?? item.duration) < 0
      )
        continue;
      const id = videoId(item);
      const title =
        typeof item.title === "string" ? item.title.trim().slice(0, 300) : "";
      if (!id || !title || seen.has(id)) continue;
      const author = item.author || item.uploaderName || "YouTube";
      const duration = Number(item.lengthSeconds ?? item.duration);
      seen.add(id);
      out.push({
        id,
        title,
        author: typeof author === "string" ? author.slice(0, 200) : "YouTube",
        duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
      });
      if (out.length >= LIMIT) break;
    }
    return out;
  }

  function parseYouTubePage(html) {
    const text = String(html).slice(0, 5000000);
    const assignment =
      /(?:\bytInitialData\s*|window\["ytInitialData"\]\s*)=\s*/g;
    let match;
    let data;
    while ((match = assignment.exec(text))) {
      const start = assignment.lastIndex;
      if (text[start] !== "{") continue;
      let depth = 0,
        quoted = false,
        escaped = false;
      for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (quoted) {
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === '"') quoted = false;
        } else if (ch === '"') quoted = true;
        else if (ch === "{") depth++;
        else if (ch === "}" && --depth === 0) {
          try {
            data = JSON.parse(text.slice(start, i + 1));
          } catch (e) {
            /* Try another assignment. */
          }
          break;
        }
      }
      if (data) break;
    }
    if (!data) throw new Error("YouTube did not return search data.");
    const textOf = (value) =>
      value?.simpleText ||
      (Array.isArray(value?.runs)
        ? value.runs.map((r) => r.text || "").join("")
        : "");
    const videos = [];
    const stack = [data];
    let visited = 0;
    while (stack.length && visited++ < 50000) {
      const node = stack.pop();
      if (!node || typeof node !== "object") continue;
      if (node.videoRenderer) {
        const video = node.videoRenderer;
        const badges = JSON.stringify(video.badges || []);
        if (
          video.upcomingEventData ||
          /LIVE_NOW|LIVE NOW|BADGE_STYLE_TYPE_LIVE_NOW|SPONSORED/i.test(badges)
        )
          continue;
        const parts = textOf(video.lengthText).split(":").map(Number);
        videos.push({
          videoId: video.videoId,
          title: textOf(video.title),
          author: textOf(
            video.ownerText || video.longBylineText || video.shortBylineText,
          ),
          duration: parts.reduce((seconds, n) => seconds * 60 + n, 0),
        });
      } else {
        const values = Array.isArray(node) ? node : Object.values(node);
        for (let i = values.length - 1; i >= 0; i--) stack.push(values[i]);
      }
    }
    return normalizeResults(videos);
  }

  function providers(query) {
    const url = `https://www.youtube.com/results?${new URLSearchParams({ search_query: query, sp: "EgIQAQ==" })}`;
    return [
      {
        url: `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
        html: true,
      },
      {
        url: `https://api.piped.private.coffee/search?q=${encodeURIComponent(query)}&filter=videos`,
      },
      {
        url: `https://inv.nadeko.net/api/v1/search?q=${encodeURIComponent(query)}&type=video`,
      },
    ];
  }

  async function fetchResults(query, signal) {
    for (const provider of providers(query)) {
      if (signal.aborted) return null;
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal.addEventListener("abort", abort, { once: true });
      const timer = root.setTimeout(abort, 4500);
      try {
        const response = await fetch(provider.url, {
          signal: controller.signal,
          credentials: "omit",
          referrerPolicy: "no-referrer",
        });
        if (!response.ok) throw new Error("Search service unavailable");
        if (provider.html) return parseYouTubePage(await response.text());
        const data = await response.json();
        const items = Array.isArray(data) ? data : data?.items;
        if (!Array.isArray(items)) throw new Error("Invalid search response");
        return normalizeResults(items);
      } catch (e) {
        if (signal.aborted) return null;
      } finally {
        root.clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      }
    }
    throw new Error("Search services unavailable");
  }

  function refreshQueueState() {
    if (!App) return;
    document.querySelectorAll("[data-search-add]").forEach((button) => {
      const id = button.dataset.searchAdd;
      const queued = App.state.queue.some((track) => track.id === id);
      button.disabled = queued || adding.has(id);
      button.textContent = queued
        ? "In tracks ✓"
        : adding.has(id)
          ? "Adding…"
          : "+ Add";
      button.setAttribute(
        "aria-label",
        `${queued ? "Already added" : "Add to tracks"}: ${button.dataset.title}`,
      );
    });
  }

  async function addResult(item) {
    if (
      adding.has(item.id) ||
      App.state.queue.some((track) => track.id === item.id)
    )
      return;
    const token = sequence;
    adding.add(item.id);
    refreshQueueState();
    try {
      const parsed = core.parseTrackTitle(item.title, item.author);
      await SB.importer.importTracks([item.id], [], {
        enqueueOnly: true,
        metadata: { [item.id]: { title: parsed.title, artist: parsed.artist } },
      });
      if (token === sequence)
        el("yt-search-status").textContent =
          `Added “${item.title}” to your tracks.`;
    } catch (e) {
      if (token === sequence)
        el("yt-search-status").textContent =
          "Could not add this song. Try again.";
    } finally {
      adding.delete(item.id);
      refreshQueueState();
    }
  }

  function renderResults() {
    const list = el("yt-search-results");
    list.replaceChildren();
    for (const item of results) {
      const row = document.createElement("li");
      row.className = "song-search-result";
      const img = SB.art.makeImg({ id: item.id }, "", "mqdefault");
      const info = document.createElement("div");
      const title = document.createElement("a");
      title.href = `https://www.youtube.com/watch?v=${item.id}`;
      title.target = "_blank";
      title.rel = "noopener noreferrer";
      title.textContent = item.title;
      const author = document.createElement("p");
      author.textContent = `${item.author}${item.duration ? ` · ${core.formatTime(item.duration)}` : ""}`;
      info.append(title, author);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "song-search-add";
      button.dataset.searchAdd = item.id;
      button.dataset.title = item.title;
      button.onclick = () => addResult(item);
      row.append(img, info, button);
      list.appendChild(row);
    }
    refreshQueueState();
  }

  function setBusy(busy) {
    el("yt-search-results").setAttribute("aria-busy", String(busy));
    el("yt-search-cancel").hidden = !busy;
  }

  function cancel() {
    if (!request) return;
    ++sequence;
    request.abort();
    request = null;
    setBusy(false);
    el("yt-search-status").textContent = "Search cancelled.";
  }

  async function search() {
    cancel();
    const query = el("yt-search-input").value.trim().slice(0, 160);
    results = [];
    renderResults();
    if (!query) {
      el("yt-search-status").textContent =
        "Enter a song or artist to search YouTube.";
      return;
    }
    const token = ++sequence;
    const controller = new AbortController();
    request = controller;
    const external = el("yt-search-external");
    external.href = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    external.hidden = false;
    el("yt-search-status").textContent = `Searching YouTube for “${query}”…`;
    setBusy(true);
    try {
      const found = await fetchResults(query, controller.signal);
      if (token !== sequence || !found) return;
      results = found;
      renderResults();
      el("yt-search-status").textContent = found.length
        ? `${found.length} results for “${query}”`
        : `No videos found for “${query}”. Try another song or artist.`;
    } catch (e) {
      if (token === sequence)
        el("yt-search-status").textContent =
          "YouTube search is unavailable through the public services right now. Retry, or open YouTube and paste a video link below.";
    } finally {
      if (token === sequence) {
        request = null;
        setBusy(false);
      }
    }
  }

  function init(app) {
    App = app;
    el("yt-search-form").onsubmit = (event) => {
      event.preventDefault();
      search();
    };
    el("yt-search-cancel").onclick = cancel;
    el("yt-search-input").oninput = () => {
      cancel();
      ++sequence;
      results = [];
      renderResults();
      el("yt-search-status").textContent = "";
      el("yt-search-external").hidden = true;
    };
  }

  const api = {
    init,
    search,
    cancel,
    refreshQueueState,
    fetchResults,
    normalizeResults,
    parseYouTubePage,
  };
  SB.search = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
