/* Metadata-only Spotify / text import. Playback remains on YouTube.
   OAuth uses PKCE in a popup: no client secret, backend, persistent token or reload. */
(function (root) {
  "use strict";
  const SB = (root.SB = root.SB || {});
  const el = (id) => document.getElementById(id);
  const MAX = 100, MAX_TEXT = 262144;
  let App, rows = [], work = null, generation = 0, saving = false, token = null, pending = null;
  const redirectUri = () => new URL("spotify-callback.html", root.location.href).href.split(/[?#]/)[0];
  function playlistId(value) {
    try {
      const u = new URL(value.trim());
      if (u.protocol !== "https:" || u.hostname !== "open.spotify.com" || u.username || u.password || u.port) return null;
      return u.pathname.match(/^\/(?:intl-[a-z-]+\/)?playlist\/([A-Za-z0-9]{22})\/?$/)?.[1] || null;
    } catch (e) { return null; }
  }
  const tidy = (s) => String(s || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 300);
  function unique(items) {
    const seen = new Set(), out = [];
    for (const item of items) {
      const title = tidy(item.title), artist = tidy(item.artist);
      const key = `${title}\n${artist}`.toLocaleLowerCase();
      if (!title || seen.has(key)) continue;
      seen.add(key); out.push({ title, artist });
    }
    if (out.length > MAX) throw Error(`Import up to ${MAX} songs at a time. Split this list into smaller batches.`);
    if (!out.length) throw Error("No songs found. Paste Title — Artist lines or a CSV with title and artist columns.");
    return out;
  }
  // RFC-style quoted fields, escaped quotes and embedded newlines. No formula evaluation.
  function csv(text, delimiter) {
    const records = []; let record = [], field = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') {
        if (quoted && text[i + 1] === '"') { field += '"'; i++; }
        else if (quoted || !field) quoted = !quoted;
        else field += ch;
      } else if (!quoted && (ch === delimiter || ch === "\n")) {
        record.push(field.replace(/\r$/, "")); field = "";
        if (ch === "\n") { records.push(record); record = []; }
      } else field += ch;
    }
    if (quoted) throw Error("CSV has an unclosed quote. Check the file and try again.");
    record.push(field.replace(/\r$/, "")); records.push(record);
    return records;
  }
  function parseText(value) {
    if (typeof value !== "string" || value.length > MAX_TEXT) throw Error("Use a text/CSV list smaller than 256 KB.");
    const text = value.replace(/^\uFEFF/, "").trim();
    if (/https?:\/\/open\.spotify\.com\//i.test(text)) throw Error("Put the Spotify link in the playlist link field, or paste song titles here instead.");
    const first = text.split(/\r?\n/)[0] || "";
    const delimiter = first.includes("\t") ? "\t" : first.includes(";") ? ";" : ",";
    const records = csv(text, delimiter);
    const headers = records[0].map(s => s.trim().toLowerCase());
    const titleCol = headers.findIndex(s => /^(track name|song name|track title|title|name|song)$/.test(s));
    const artistCol = headers.findIndex(s => /^(artist|artists|artist name|artist names|artist name\(s\))$/.test(s));
    if (titleCol >= 0) {
      if (artistCol < 0) throw Error("CSV needs both title and artist columns (for example Track Name,Artist Name(s)).");
      return unique(records.slice(1).filter(r => r.some(s => s.trim())).map(r => ({ title: r[titleCol], artist: r[artistCol] })));
    }
    return unique(text.split(/\r?\n/).filter(s => s.trim()).map(line => {
      const parts = line.split(/\s+[—–-]\s+/);
      return { title: parts.shift(), artist: parts.join(" — ") };
    }));
  }
  function spotifyTracks(items) {
    return items.flatMap(entry => {
      const t = entry?.item ?? entry?.track;
      if (!t || t.type !== "track" || entry.is_local || t.is_local || !t.name) return [];
      return [{ title: t.name, artist: (t.artists || []).map(a => a.name).filter(Boolean).join(", ") }];
    });
  }
  function status(message) { el("sp-status").textContent = message; }
  function busy(value) {
    value = value || saving;
    el("sp-review").setAttribute("aria-busy", String(value));
    el("sp-stop").hidden = !work;
    for (const id of ["sp-load", "sp-parse", "sp-find", "sp-connect", "sp-file", "sp-disconnect"]) el(id).disabled = value;
    updateSelection();
  }
  function selected() {
    const seen = new Set();
    return rows.flatMap(row => {
      const item = row.matches.find(m => m.id === row.choice);
      if (!item || seen.has(item.id)) return [];
      seen.add(item.id);
      const parsed = root.PlayerCore.parseTrackTitle(item.title, item.author);
      return [{ id: item.id, title: parsed.title, artist: parsed.artist }];
    });
  }
  function updateSelection() {
    const count = selected().length;
    el("sp-selection").textContent = `${count} match${count === 1 ? "" : "es"} selected`;
    el("sp-add").disabled = !count || !!work || saving;
    el("sp-save").disabled = !count || !!work || saving;
    el("sp-find").disabled = !rows.length || !!work || saving;
  }
  function render() {
    const list = el("sp-review"); list.replaceChildren();
    rows.forEach((row, index) => {
      const li = document.createElement("li"); li.className = "spotify-match";
      const heading = document.createElement("strong"); heading.textContent = `${index + 1}. ${row.title}${row.artist ? ` — ${row.artist}` : ""}`;
      const label = document.createElement("label"); label.textContent = "YouTube search"; label.htmlFor = `sp-query-${index}`;
      const query = document.createElement("input"); query.id = label.htmlFor; query.maxLength = 160; query.value = row.query;
      query.oninput = () => { cancel(false); row.query = query.value; row.matches = []; row.choice = ""; row.note = "Search edited; find matches again."; choices.replaceChildren(new Option("Skip this song", "")); note.textContent = row.note; link.hidden = true; updateSelection(); };
      const choices = document.createElement("select"); choices.setAttribute("aria-label", `YouTube match for ${row.title}`);
      choices.append(new Option("Skip this song / choose a match", ""));
      row.matches.forEach(m => choices.append(new Option(`${m.title} · ${m.author}${m.duration ? ` · ${root.PlayerCore.formatTime(m.duration)}` : ""}`, m.id)));
      choices.value = row.choice;
      const link = document.createElement("a"); link.textContent = "Check on YouTube ↗"; link.target = "_blank"; link.rel = "noopener noreferrer";
      const syncLink = () => { link.hidden = !row.choice; if (row.choice) link.href = `https://www.youtube.com/watch?v=${row.choice}`; };
      choices.onchange = () => { row.choice = choices.value; syncLink(); updateSelection(); }; syncLink();
      const retry = document.createElement("button"); retry.type = "button"; retry.className = "pill-btn ghost"; retry.textContent = "Find matches";
      retry.onclick = () => find([row]);
      const note = document.createElement("p"); note.textContent = row.note; note.className = "song-search-note";
      li.append(heading, label, query, retry, choices, link, note); list.append(li);
    });
    el("sp-review-panel").hidden = !rows.length;
    updateSelection();
  }
  function cancel(announce = true) {
    generation++;
    if (!work) return;
    work.abort(); work = null; busy(false);
    if (announce) status("Stopped. Completed matches are kept; choose songs or retry.");
  }
  function setRows(items) {
    rows = items.map(item => ({ ...item, query: `${item.title} ${item.artist}`.trim().slice(0, 160), matches: [], choice: "", note: "Not searched yet." }));
    render(); status(`${rows.length} song${rows.length === 1 ? "" : "s"} ready. Find YouTube matches, then choose the versions to import. Nothing is added automatically.`);
  }
  async function find(targets = rows) {
    if (saving) return;
    cancel(false);
    const seq = ++generation, controller = new AbortController(); work = controller; busy(true);
    try {
      for (let i = 0; i < targets.length; i++) {
        const row = targets[i];
        status(`Finding matches ${i + 1}/${targets.length}. Review each version before adding.`);
        try {
          if (!row.query.trim()) throw Error("Enter a search query.");
          const matches = await SB.search.fetchResults(row.query.trim(), controller.signal);
          if (seq !== generation || controller.signal.aborted) return;
          row.matches = (matches || []).slice(0, 5); row.choice = "";
          row.note = row.matches.length ? "Choose a match above; check the title, artist and version." : "No matches found. Edit the search and retry.";
        } catch (e) {
          if (seq !== generation || controller.signal.aborted) return;
          row.note = "Search unavailable. Edit the query or retry later.";
        }
        render();
      }
      status("Search finished. Choose a YouTube version for each song you want; unchosen songs will be skipped.");
    } finally {
      if (seq === generation) { work = null; busy(false); }
    }
  }
  async function requestJson(url, options = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) controller.abort();
    const timer = root.setTimeout(abort, 15000);
    try {
      const response = await root.fetch(url, { ...options, signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer" });
      if (!response.ok) {
        if (response.status === 401) { token = null; authPaint(); throw Error("Spotify sign-in expired. Connect again."); }
        if (response.status === 403) throw Error("Spotify blocked this playlist. New development apps can read only playlists you own or collaborate on. Use a pasted list/CSV instead.");
        if (response.status === 429) throw Error("Spotify rate limit reached. Wait and try again later.");
        throw Error(`Spotify request failed (${response.status}). Try again, or use a pasted list/CSV.`);
      }
      return await response.json();
    } finally { root.clearTimeout(timer); options.signal?.removeEventListener("abort", abort); }
  }
  async function loadSpotify() {
    if (saving) return;
    const id = playlistId(el("sp-url").value);
    if (!id) { status("Enter an https://open.spotify.com/playlist/… link. Private and personalized playlists may not be accessible."); return; }
    if (!token || token.expires <= Date.now()) { token = null; authPaint(); status("Connect Spotify first using the setup below, or use a pasted list/CSV. A link alone cannot grant playlist access."); return; }
    cancel(false); const seq = ++generation, controller = new AbortController(); work = controller; busy(true);
    status("Reading Spotify playlist metadata…");
    try {
      const api = `https://api.spotify.com/v1/playlists/${id}`;
      const headers = { Authorization: `Bearer ${token.value}` };
      const data = await requestJson(api, { headers, signal: controller.signal });
      let page = data.items || data.tracks;
      if (!page || !Array.isArray(page.items)) throw Error("Spotify did not expose this playlist’s tracks. Use a playlist you own or collaborate on, or paste a song list/CSV.");
      const items = [...page.items]; let pages = 0;
      while (page.next) {
        if (++pages > 10) throw Error("Playlist is too large. Import up to 100 songs in a smaller playlist or CSV.");
        const next = new URL(page.next);
        if (next.origin !== "https://api.spotify.com" || ![`${new URL(api).pathname}/items`, `${new URL(api).pathname}/tracks`].includes(next.pathname)) throw Error("Spotify returned an invalid pagination URL.");
        page = await requestJson(next.href, { headers, signal: controller.signal });
        if (!Array.isArray(page.items)) throw Error("Spotify returned invalid track data.");
        items.push(...page.items);
        if (items.length > 1000) throw Error("Playlist is too large. Use a smaller playlist or CSV.");
      }
      if (seq !== generation) return;
      setRows(unique(spotifyTracks(items)));
    } catch (e) { if (seq === generation) status(controller.signal.aborted ? "Spotify request stopped. Try again." : e.message); }
    finally { if (seq === generation) { work = null; busy(false); } }
  }
  function authPaint() {
    el("sp-connect").textContent = token ? "Reconnect Spotify" : "Connect Spotify";
    el("sp-disconnect").hidden = !token;
  }
  const random = () => Array.from(root.crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, "0")).join("");
  async function challenge(verifier) {
    const bytes = new Uint8Array(await root.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    return root.btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function clearPending() {
    if (pending) { root.clearInterval(pending.timer); try { pending.popup.close(); } catch (e) {} pending = null; }
  }
  async function connect() {
    const client = el("sp-client").value.trim();
    if (!/^[a-f0-9]{32}$/i.test(client)) { status("Enter your public Spotify app Client ID in setup. Never enter a client secret. Pasted lists/CSV work without setup."); el("sp-setup").open = true; return; }
    if (!root.crypto?.subtle) { status("Spotify sign-in requires a secure HTTPS connection."); return; }
    clearPending();
    const popup = root.open("about:blank", "spotibai-spotify", "popup,width=520,height=720");
    if (!popup) { status("Allow the Spotify sign-in popup and try again. Playback will stay in this window."); return; }
    const state = random(), verifier = random();
    const attempt = { popup, state, verifier, client, created: Date.now(), timer: null };
    pending = attempt;
    attempt.timer = root.setInterval(() => {
      if (pending !== attempt) return;
      if (popup.closed || Date.now() - attempt.created > 300000) { clearPending(); status("Spotify sign-in closed or timed out. Try again, or paste a song list."); }
    }, 1000);
    try {
      const codeChallenge = await challenge(verifier);
      if (pending !== attempt) return;
      const url = new URL("https://accounts.spotify.com/authorize");
      url.search = new URLSearchParams({ client_id: client, response_type: "code", redirect_uri: redirectUri(), scope: "playlist-read-private playlist-read-collaborative", state, code_challenge_method: "S256", code_challenge: codeChallenge });
      popup.location.href = url.href;
      status("Complete Spotify sign-in in the popup. Your music keeps playing here.");
    } catch (e) { if (pending === attempt) { clearPending(); status("Could not start secure Spotify sign-in. Try again or use a song list."); } }
  }
  async function receiveAuth(event) {
    const attempt = pending, data = event.data;
    if (!attempt || event.origin !== root.location.origin || event.source !== attempt.popup || data?.type !== "spotibai-spotify-auth") return;
    if (data.state !== attempt.state || Date.now() - attempt.created > 300000) { clearPending(); status("Spotify sign-in could not be verified. Please reconnect."); return; }
    clearPending();
    if (data.error || typeof data.code !== "string" || !data.code || data.code.length > 4096) { status("Spotify sign-in was not completed. You can still paste a song list/CSV."); return; }
    cancel(false); const seq = ++generation, controller = new AbortController(); work = controller; busy(true);
    try {
      const result = await requestJson("https://accounts.spotify.com/api/token", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: controller.signal,
        body: new URLSearchParams({ grant_type: "authorization_code", client_id: attempt.client, code: data.code, redirect_uri: redirectUri(), code_verifier: attempt.verifier }).toString(),
      });
      if (seq !== generation) return;
      if (typeof result.access_token !== "string" || !(Number(result.expires_in) > 0)) throw Error("Spotify did not return a valid sign-in session.");
      token = { value: result.access_token, expires: Date.now() + Number(result.expires_in) * 1000 - 30000 };
      authPaint(); status("Spotify connected for this tab only. Now load your playlist. Spotify may restrict playlists you do not own.");
    } catch (e) { if (seq === generation) status(`Could not connect. ${e.message}`); }
    finally { if (seq === generation) { work = null; busy(false); } }
  }
  async function add() {
    const tracks = selected(); if (!tracks.length || work || saving) return;
    const missing = tracks.filter(t => !App.state.queue.some(q => q.id === t.id));
    if (App.state.queue.length + missing.length > 500) { status("Your Tracks has a 500-song limit. Remove some songs or save these matches as a playlist instead."); return; }
    if (!missing.length) { status("These matches are already in Your Tracks."); return; }
    // Existing importer preserves the active track/scope and checks YouTube availability.
    saving = true; busy(true);
    try {
      await SB.importer.importTracks(missing.map(t => t.id), [], { enqueueOnly: true, metadata: Object.fromEntries(missing.map(t => [t.id, { title: t.title, artist: t.artist }])) });
      status(`Submitted ${missing.length} matches to Your Tracks. Check import status for unavailable videos. Playback was not interrupted.`);
    } catch (e) { status("Some matches could not be added. Check Your Tracks and retry."); }
    finally { saving = false; busy(false); }
  }
  function init(app) {
    App = app;
    el("sp-redirect").textContent = redirectUri();
    el("sp-load").onclick = loadSpotify;
    el("sp-url").oninput = () => { cancel(); ++generation; };
    el("sp-text").oninput = () => { ++generation; cancel(); };
    el("sp-connect").onclick = connect;
    el("sp-disconnect").onclick = () => { cancel(false); clearPending(); token = null; authPaint(); status("Spotify disconnected from this tab. No access tokens were saved."); };
    el("sp-parse").onclick = () => { cancel(false); ++generation; try { setRows(parseText(el("sp-text").value)); } catch (e) { status(e.message); } };
    el("sp-file").onchange = async () => {
      const file = el("sp-file").files?.[0]; if (!file) return;
      cancel(false); const seq = ++generation;
      try {
        if (file.size > MAX_TEXT) throw Error("Use a text/CSV file smaller than 256 KB.");
        const text = await file.text();
        if (seq !== generation) return;
        el("sp-text").value = text; setRows(parseText(text));
      } catch (e) { if (seq === generation) status(e.message); }
      finally { el("sp-file").value = ""; }
    };
    el("sp-find").onclick = () => find();
    el("sp-stop").onclick = () => cancel();
    el("sp-add").onclick = add;
    el("sp-save").onclick = () => { const tracks = selected(); if (!tracks.length || work || saving) return; App.closeAddModal(); SB.playlists.openPicker(tracks); };
    root.addEventListener("message", receiveAuth);
    root.addEventListener("pagehide", () => { clearPending(); token = null; cancel(false); });
    busy(false); authPaint();
  }
  SB.spotifyImport = { init, cancel: () => { cancel(); clearPending(); }, playlistId, parseText, spotifyTracks };
  if (typeof module === "object" && module.exports) module.exports = SB.spotifyImport;
})(typeof globalThis !== "undefined" ? globalThis : this);
