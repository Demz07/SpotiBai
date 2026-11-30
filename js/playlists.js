/* Named playlists are independent snapshots, not aliases into the playback queue. */
(function (root) {
  "use strict";
  const SB = (root.SB = root.SB || {});
  const KEY = "spotibai:playlists";
  const el = (id) => document.getElementById(id);
  const dots = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
  let App, lists = [], focusReturn = null, detailId = null;
  const nameFor = (name) => typeof name === "string" ? name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80) : "";
  const tracksFor = (tracks) => root.PlayerCore.parseSavedQueue(JSON.stringify({ tracks: Array.isArray(tracks) ? tracks.slice(0, 500) : [] }))?.tracks || [];
  const songCount = (n) => `${n} song${n === 1 ? "" : "s"}`;
  const missingTracks = (tracks, existing) => {
    const ids = new Set(existing.map((track) => track.id));
    return tracks.filter((track) => !ids.has(track.id));
  };
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const covers = new Set();
  let coverTimer = null, motion;
  function coverImage(track, className = "") {
    const img = node("img", undefined, className);
    img.alt = ""; img.loading = "lazy"; img.decoding = "async"; img.draggable = false;
    const fallback = SB.art?.youtubeThumb?.(track.id, "hqdefault") || `https://i.ytimg.com/vi/${track.id}/hqdefault.jpg`;
    const official = SB.art?.officialArtFor?.(track.id);
    img.dataset.trackId = track.id;
    img.dataset.quality = "hqdefault";
    img.dataset.official = official ? "1" : "0";
    img.onerror = () => {
      if (img.dataset.official === "1") {
        img.dataset.official = "0"; img.src = fallback;
      } else { img.hidden = true; }
    };
    img.src = official || fallback;
    return img;
  }
  function artwork(tracks, kind) {
    const stage = node("div", undefined, `playlist-artwork playlist-artwork-${kind}`);
    stage.setAttribute("aria-hidden", "true");
    stage.append(node("span", "♫", "playlist-art-placeholder"));
    if (!tracks.length) return stage;
    const first = coverImage(tracks[0], "is-current");
    stage.append(first);
    if (tracks.length > 1) covers.add({ stage, tracks, index: 0, active: first, kind, request: 0 });
    return stage;
  }
  function rotateCovers() {
    if (document.hidden || motion?.matches) return;
    for (const cover of covers) {
      if (!cover.stage.isConnected) { covers.delete(cover); continue; }
      if (cover.kind === "card" && (App.state?.view !== "library" || el("playlist-dialog").open)) continue;
      if (cover.kind === "header" && App.state?.view !== `playlist:${detailId}`) continue;
      if (cover.kind === "card") {
        const rect = cover.stage.getBoundingClientRect();
        const bounds = el("playlist-list").getBoundingClientRect();
        if (rect.width > 0 && (rect.right <= bounds.left || rect.left >= bounds.right || rect.bottom <= 0 || rect.top >= root.innerHeight)) continue;
      }
      if (cover.stage.matches(":hover") || cover.stage.parentElement?.matches(":focus-visible")) continue;
      cover.index = (cover.index + 1) % cover.tracks.length;
      const pending = cover.stage.querySelector("img:not(.is-current)");
      if (pending) { pending.onload = pending.onerror = null; pending.remove(); }
      const request = ++cover.request;
      const next = coverImage(cover.tracks[cover.index]);
      next.loading = "eager";
      const reveal = () => {
        if (!cover.stage.isConnected || request !== cover.request || next.hidden) return;
        cover.active.classList.remove("is-current");
        next.classList.add("is-current");
        cover.active = next;
      };
      next.onload = reveal;
      cover.stage.append(next);
      if (next.complete && next.naturalWidth) reveal();
    }
  }
  function syncCoverTimer() {
    if (coverTimer !== null) root.clearInterval(coverTimer);
    coverTimer = null;
    for (const cover of covers) ++cover.request; // Ignore late frames after pause/hide/screen changes.
    if (!document.hidden && !motion?.matches && covers.size) coverTimer = root.setInterval(rotateCovers, 4500);
  }
  function clearDetailArt() {
    el("playlist-page-art").replaceChildren();
    for (const cover of covers) if (cover.kind === "header") { ++cover.request; covers.delete(cover); }
  }
  function load() {
    try {
      const data = JSON.parse(root.localStorage.getItem(KEY));
      if (data?.v !== 1 || !Array.isArray(data.playlists)) return;
      const seen = new Set();
      lists = data.playlists.slice(0, 100).flatMap((p) => {
        if (!p || typeof p.id !== "string" || !/^[\w-]{1,100}$/.test(p.id) || seen.has(p.id) || !nameFor(p.name)) return [];
        seen.add(p.id);
        return [{ id: p.id, name: nameFor(p.name), tracks: tracksFor(p.tracks) }];
      });
    } catch (e) { /* Malformed/unavailable storage must not break playback. */ }
  }
  function commit(next) {
    try { root.localStorage.setItem(KEY, JSON.stringify({ v: 1, playlists: next })); }
    catch (e) { status("Could not save playlists on this device. Free some storage and try again."); return false; }
    lists = next;
    render();
    if (detailId && App.state?.view === `playlist:${detailId}` && lists.some(p => p.id === detailId)) renderDetail(detailId);
    return true;
  }
  function node(tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  function button(text, action, cls = "playlist-choice") {
    const b = node("button", text, cls); b.type = "button"; b.onclick = action; return b;
  }
  function status(text) { el("playlist-status").textContent = text; }
  function close() {
    const d = el("playlist-dialog");
    syncCoverTimer();
    if (d.open) { if (typeof d.close === "function") d.close(); else d.removeAttribute("open"); }
    const fallback = App.state?.view === `playlist:${detailId}` ? el("playlist-page-title") : el("playlist-create");
    const target = focusReturn?.isConnected && !focusReturn.closest("[inert]") ? focusReturn : fallback;
    target?.focus({ preventScroll: true });
  }
  function screen(title, description = "") {
    const d = el("playlist-dialog");
    syncCoverTimer();
    d.scrollTop = 0;
    if (!d.open) focusReturn = document.activeElement;
    el("playlist-dialog-title").textContent = title;
    el("playlist-description").textContent = description;
    el("playlist-body").replaceChildren(); status("");
    if (!d.open) { if (typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", ""); }
    el("playlist-dialog-close").focus();
    return el("playlist-body");
  }
  function createForm(body, tracks = []) {
    const selected = tracksFor(tracks);
    const form = node("form", undefined, "playlist-create-form");
    const label = node("label", "New playlist name"); label.htmlFor = "playlist-name";
    const input = node("input"); input.id = "playlist-name"; input.maxLength = 80; input.required = true; input.autocomplete = "off"; input.placeholder = "e.g. Late night favorites";
    const submit = node("button", selected.length ? `Create & add ${selected.length === 1 ? "song" : songCount(selected.length)}` : "Create playlist", "pill-btn primary"); submit.type = "submit";
    form.append(label, input, submit);
    form.onsubmit = (e) => {
      e.preventDefault();
      const name = nameFor(input.value);
      if (!name) { status("Enter a playlist name."); input.focus(); return; }
      if (lists.some((p) => p.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { status("A playlist with this name already exists. Choose it above or use another name."); return; }
      if (lists.length >= 100) { status("You can save up to 100 playlists on this device."); return; }
      const id = root.crypto?.randomUUID?.() || `pl-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const created = { id, name, tracks: copy(selected) };
      if (commit([...lists, created])) {
        if (selected.length) { close(); App.flash(`ADDED ${songCount(selected.length)} TO ${name}`); }
        else openPlaylist(id);
      }
    };
    body.append(form);
    return input;
  }
  function openPicker(tracks) {
    // Capture independent metadata/order now; queue/selection edits while the
    // dialog is open must not change what this Add operation will save.
    const selected = tracksFor(Array.isArray(tracks) ? tracks : [tracks]);
    if (!selected.length) return;
    const description = selected.length === 1 ? App.displayCase(selected[0].title) : `${songCount(selected.length)} selected`;
    const body = screen("Add to playlist", `${description} · Choose a playlist or create a new one.`);
    const choices = node("div", undefined, "playlist-choices");
    if (!lists.length) choices.append(node("p", "No playlists yet. Create your first one below.", "playlist-empty"));
    lists.forEach((p) => {
      const missing = missingTracks(selected, p.tracks);
      const b = button(`${p.name} · ${missing.length ? songCount(p.tracks.length) : "Already added"}`, () => {
        const current = lists.find((list) => list.id === p.id);
        if (!current) return;
        const additions = missingTracks(selected, current.tracks);
        if (!additions.length) return;
        if (current.tracks.length + additions.length > 500) {
          status(`This playlist has a 500-song limit. Adding ${songCount(additions.length)} would exceed it. Choose another playlist or create a new one.`);
          return; // Never silently save only part of the selection.
        }
        if (commit(lists.map((list) => list.id === p.id ? { ...list, tracks: [...list.tracks, ...additions] } : list))) {
          close(); App.flash(`ADDED ${songCount(additions.length)} TO ${p.name}`);
        }
      });
      b.dataset.playlistId = p.id; b.disabled = !missing.length; choices.append(b);
    });
    body.append(choices);
    if (selected.length > 1) body.append(node("p", "Songs already in a playlist are skipped. Your tracks stay unchanged.", "playlist-empty"));
    createForm(body, selected);
  }
  function confirmAction(title, description, action, back) {
    const body = screen(title, description);
    body.append(button("Cancel", back), button("Remove", action, "playlist-choice destructive"));
    body.firstChild.focus();
  }
  function openSong(track, options = {}) {
    const body = screen("Song options", `${App.displayCase(track.title)} — ${App.displayCase(track.artist)}`);
    body.append(button("Add to playlist", () => openPicker(track)));
    if (options.remove) body.append(button("Remove from tracks", () => { close(); options.remove(); }, "playlist-choice destructive"));
    if (options.playlistId) body.append(button("Remove from this playlist", () => {
      const id = options.playlistId;
      confirmAction("Remove song?", "Only this playlist changes. The song stays in your tracks and other playlists.", () => {
        if (commit(lists.map((p) => p.id === id ? { ...p, tracks: p.tracks.filter((t) => t.id !== track.id) } : p))) openPlaylist(id);
      }, () => openPlaylist(id));
    }, "playlist-choice destructive"));
  }
  function openPlaylist(id) {
    if (!lists.some(list => list.id === id)) return;
    if (el("playlist-dialog").open) close();
    App.showView(`playlist:${id}`);
  }
  const playIcon = playing => playing
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zm6 0h4v14h-4z"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 4 13 8-13 8z"/></svg>';
  function syncPlayback() {
    const p = lists.find(list => list.id === detailId); if (!p) return;
    const active = App.isSavedPlaylistActive?.(p.tracks);
    const playing = active && App.state.isPlaying;
    const play = el("playlist-page-play");
    play.innerHTML = playIcon(playing);
    play.setAttribute("aria-label", playing ? "Pause playlist" : "Play playlist");
    el("playlist-page-shuffle").setAttribute("aria-pressed", String(!!active && App.state.isShuffle));
    const current = App.state.queue?.[App.state.currentIndex]?.id;
    el("playlist-page-tracks").querySelectorAll("[data-playlist-track]").forEach(row => {
      const selected = active && row.dataset.playlistTrack === current;
      row.classList.toggle("is-current", !!selected);
      const b = row.querySelector(".playlist-track-play");
      b.setAttribute("aria-label", `${selected && playing ? "Pause" : "Play"} ${row.dataset.title}`);
      b.innerHTML = `<span class="playlist-track-number">${row.dataset.number}</span>${playIcon(selected && playing)}`;
      const song = row.querySelector(".playlist-track-song");
      song.setAttribute("aria-label", `${selected && playing ? "Pause" : "Play"} ${row.dataset.title} by ${row.querySelector(".playlist-song-artist").textContent}`);
      if (selected) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
    });
  }
  function renderDetail(id) {
    const p = lists.find(list => list.id === id); if (!p) return;
    detailId = id;
    clearDetailArt();
    if (p.tracks.length) el("playlist-page-art").append(artwork(p.tracks, "header"));
    el("playlist-page-title").textContent = p.name;
    el("playlist-page-description").textContent = `${songCount(p.tracks.length)} · Saved on this device`;
    el("playlist-page-artists").textContent = [...new Set(p.tracks.map(t => App.displayCase(t.artist)).filter(Boolean))].slice(0, 3).join(", ");
    el("playlist-page-back").onclick = () => App.showView("library");
    const start = (index, shuffle) => App.playSavedPlaylist(copy(p.tracks), index, p.name, { keepView: true, ...(typeof shuffle === "boolean" ? { shuffle } : {}) });
    const play = el("playlist-page-play"); play.disabled = !p.tracks.length;
    play.onclick = () => { if (App.isSavedPlaylistActive?.(p.tracks)) App.togglePlay(); else start(0, false); };
    const shuffle = el("playlist-page-shuffle"); shuffle.disabled = !p.tracks.length;
    shuffle.onclick = () => { if (App.isSavedPlaylistActive?.(p.tracks)) App.toggleShuffle(); else start(Math.floor(Math.random() * p.tracks.length), true); };
    el("playlist-page-delete").onclick = () => confirmAction("Delete playlist?", `Delete “${p.name}”? Songs stay in your tracks and other playlists.`, () => {
      if (commit(lists.filter(list => list.id !== id))) { close(); detailId = null; clearDetailArt(); App.showView("library"); App.flash("PLAYLIST DELETED"); }
    }, () => openPlaylist(id));
    const body = el("playlist-page-tracks"); body.replaceChildren();
    if (!p.tracks.length) body.append(node("p", "This playlist is empty. Use a song’s three-dot button to add it here.", "playlist-empty"));
    p.tracks.forEach((track, index) => {
      const row = node("div", undefined, "playlist-track"); row.dataset.playlistTrack = track.id; row.dataset.number = index + 1; row.dataset.title = App.displayCase(track.title);
      const playSong = button("", () => {
        const current = App.state.queue?.[App.state.currentIndex];
        if (App.isSavedPlaylistActive?.(p.tracks) && current?.id === track.id) App.togglePlay(); else start(index);
      }, "playlist-track-play");
      const song = button("", () => playSong.click(), "playlist-track-song");
      const art = node("span", undefined, "playlist-song-art"); art.setAttribute("aria-hidden", "true");
      art.append(node("span", "♫", "playlist-art-placeholder"), coverImage(track));
      const meta = node("span", undefined, "playlist-song-meta");
      meta.append(node("span", App.displayCase(track.title), "playlist-song-title"), node("span", App.displayCase(track.artist), "playlist-song-artist"));
      song.append(art, meta); song.setAttribute("aria-label", `Play ${App.displayCase(track.title)} by ${App.displayCase(track.artist)}`);
      const details = SB.art?.metadataFor?.(track.id) || {};
      const album = node("span", details.album || "—", "playlist-track-album"); album.dataset.albumId = track.id;
      const duration = node("span", details.duration ? root.PlayerCore.formatTime(details.duration) : "—", "playlist-track-time"); duration.dataset.durationId = track.id;
      const actions = node("div", undefined, "playlist-track-actions");
      if (SB.likes) actions.append(SB.likes.makeButton(track));
      const more = button("", () => openSong(track, { playlistId: id }), "icon-btn song-more");
      more.innerHTML = dots; more.setAttribute("aria-label", `Options for ${App.displayCase(track.title)}`); more.setAttribute("aria-haspopup", "dialog");
      actions.append(more); row.append(playSong, song, album, duration, actions); body.append(row);
    });
    syncPlayback(); syncCoverTimer();
  }
  function render() {
    const container = el("playlist-list"); if (!container) return;
    for (const cover of covers) if (cover.kind === "card") { ++cover.request; covers.delete(cover); }
    container.replaceChildren();
    if (!lists.length) container.append(node("p", "Save your favorites into playlists of your own.", "playlist-empty"));
    lists.forEach((p) => {
      const b = button("", () => openPlaylist(p.id), "playlist-card");
      b.append(artwork(p.tracks, "card"), node("strong", p.name), node("span", songCount(p.tracks.length))); b.dataset.playlistId = p.id;
      container.append(b);
    });
    syncCoverTimer();
  }
  function init(app) {
    App = app;
    motion = root.matchMedia?.("(prefers-reduced-motion: reduce)");
    motion?.addEventListener?.("change", syncCoverTimer);
    document.addEventListener("visibilitychange", syncCoverTimer);
    load(); render();
    el("playlist-create").onclick = () => { const body = screen("Create playlist", "Give your new playlist a name."); createForm(body).focus(); };
    el("playlist-dialog-close").onclick = close;
    el("playlist-dialog").addEventListener("cancel", (e) => { e.preventDefault(); close(); });
    el("playlist-dialog").addEventListener("click", (e) => { if (e.target === el("playlist-dialog")) close(); });
    el("playlist-dialog").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } });
  }
  SB.playlists = { init, openSong, openPicker, openPlaylist, renderDetail, syncPlayback, hasPlaylist: id => lists.some(p => p.id === id), getAll: () => copy(lists) };
})(globalThis);
