/* Named playlists are independent snapshots, not aliases into the playback queue. */
(function (root) {
  "use strict";
  const SB = (root.SB = root.SB || {});
  const KEY = "spotibai:playlists";
  const el = (id) => document.getElementById(id);
  const dots = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
  let App, lists = [], focusReturn = null;
  const nameFor = (name) => typeof name === "string" ? name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80) : "";
  const tracksFor = (tracks) => root.PlayerCore.parseSavedQueue(JSON.stringify({ tracks: Array.isArray(tracks) ? tracks.slice(0, 500) : [] }))?.tracks || [];
  const songCount = (n) => `${n} song${n === 1 ? "" : "s"}`;
  const copy = (value) => JSON.parse(JSON.stringify(value));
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
    if (d.open) { if (typeof d.close === "function") d.close(); else d.removeAttribute("open"); }
    const target = focusReturn?.isConnected ? focusReturn : el("playlist-create");
    target?.focus({ preventScroll: true });
  }
  function screen(title, description = "") {
    const d = el("playlist-dialog");
    if (!d.open) focusReturn = document.activeElement;
    el("playlist-dialog-title").textContent = title;
    el("playlist-description").textContent = description;
    el("playlist-body").replaceChildren(); status("");
    if (!d.open) { if (typeof d.showModal === "function") d.showModal(); else d.setAttribute("open", ""); }
    el("playlist-dialog-close").focus();
    return el("playlist-body");
  }
  function createForm(body, track) {
    const form = node("form", undefined, "playlist-create-form");
    const label = node("label", "New playlist name"); label.htmlFor = "playlist-name";
    const input = node("input"); input.id = "playlist-name"; input.maxLength = 80; input.required = true; input.autocomplete = "off"; input.placeholder = "e.g. Late night favorites";
    const submit = node("button", track ? "Create & add song" : "Create playlist", "pill-btn primary"); submit.type = "submit";
    form.append(label, input, submit);
    form.onsubmit = (e) => {
      e.preventDefault();
      const name = nameFor(input.value);
      if (!name) { status("Enter a playlist name."); input.focus(); return; }
      if (lists.some((p) => p.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { status("A playlist with this name already exists. Choose it above or use another name."); return; }
      if (lists.length >= 100) { status("You can save up to 100 playlists on this device."); return; }
      const id = root.crypto?.randomUUID?.() || `pl-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const created = { id, name, tracks: tracksFor(track ? [track] : []) };
      if (commit([...lists, created])) {
        if (track) { close(); App.flash(`ADDED TO ${name}`); }
        else openPlaylist(id);
      }
    };
    body.append(form);
    return input;
  }
  function openPicker(track) {
    const savedTrack = tracksFor([track])[0];
    if (!savedTrack) return;
    const body = screen("Add to playlist", `${App.displayCase(savedTrack.title)} · Choose a playlist or create a new one.`);
    const choices = node("div", undefined, "playlist-choices");
    if (!lists.length) choices.append(node("p", "No playlists yet. Create your first one below.", "playlist-empty"));
    lists.forEach((p) => {
      const exists = p.tracks.some((t) => t.id === savedTrack.id);
      const b = button(`${p.name} · ${exists ? "Already added" : songCount(p.tracks.length)}`, () => {
        const current = lists.find((list) => list.id === p.id);
        if (!current || current.tracks.some((t) => t.id === savedTrack.id)) return;
        if (current.tracks.length >= 500) { status("This playlist has reached its 500-song limit."); return; }
        if (commit(lists.map((list) => list.id === p.id ? { ...list, tracks: [...list.tracks, savedTrack] } : list))) {
          close(); App.flash(`ADDED TO ${p.name}`);
        }
      });
      b.dataset.playlistId = p.id; b.disabled = exists; choices.append(b);
    });
    body.append(choices); createForm(body, savedTrack);
  }
  function confirmAction(title, description, action, back) {
    const body = screen(title, description);
    body.append(button("Cancel", back), button("Remove", action, "playlist-choice destructive"));
    body.firstChild.focus();
  }
  function openSong(track, options = {}) {
    const body = screen("Song options", `${App.displayCase(track.title)} — ${App.displayCase(track.artist)}`);
    body.append(button("Add to playlist", () => openPicker(track)));
    if (options.remove) body.append(button("Remove from queue", () => { close(); options.remove(); }, "playlist-choice destructive"));
    if (options.playlistId) body.append(button("Remove from this playlist", () => {
      const id = options.playlistId;
      confirmAction("Remove song?", "Only this playlist changes. The song stays in your queue and other playlists.", () => {
        if (commit(lists.map((p) => p.id === id ? { ...p, tracks: p.tracks.filter((t) => t.id !== track.id) } : p))) openPlaylist(id);
      }, () => openPlaylist(id));
    }, "playlist-choice destructive"));
  }
  function openPlaylist(id) {
    const p = lists.find((list) => list.id === id); if (!p) return;
    const body = screen(p.name, `${songCount(p.tracks.length)} · Saved on this device`);
    const tools = node("div", undefined, "playlist-detail-tools");
    const play = button("Play playlist", () => { close(); App.playSavedPlaylist(copy(p.tracks), 0, p.name); }, "pill-btn primary"); play.disabled = !p.tracks.length;
    tools.append(play, button("Delete playlist", () => confirmAction("Delete playlist?", `Delete “${p.name}”? Songs stay in your queue and other playlists.`, () => {
      if (commit(lists.filter((list) => list.id !== id))) { close(); App.flash("PLAYLIST DELETED"); }
    }, () => openPlaylist(id)), "pill-btn ghost"));
    body.append(tools);
    if (!p.tracks.length) body.append(node("p", "This playlist is empty. Use a song’s three-dot button to add it here.", "playlist-empty"));
    p.tracks.forEach((track, index) => {
      const row = node("div", undefined, "playlist-song");
      const playSong = button(`${App.displayCase(track.title)} — ${App.displayCase(track.artist)}`, () => { close(); App.playSavedPlaylist(copy(p.tracks), index, p.name); });
      const more = button("", () => openSong(track, { playlistId: id }), "icon-btn song-more");
      more.innerHTML = dots; more.setAttribute("aria-label", `Options for ${App.displayCase(track.title)}`); more.setAttribute("aria-haspopup", "dialog");
      row.append(playSong, more); body.append(row);
    });
  }
  function render() {
    const container = el("playlist-list"); if (!container) return;
    container.replaceChildren();
    if (!lists.length) container.append(node("p", "Save your favorites into playlists of your own.", "playlist-empty"));
    lists.forEach((p) => {
      const b = button("", () => openPlaylist(p.id), "playlist-card");
      b.append(node("strong", p.name), node("span", songCount(p.tracks.length))); b.dataset.playlistId = p.id;
      container.append(b);
    });
  }
  function init(app) {
    App = app; load(); render();
    el("playlist-create").onclick = () => { const body = screen("Create playlist", "Give your new playlist a name."); createForm(body).focus(); };
    el("playlist-dialog-close").onclick = close;
    el("playlist-dialog").addEventListener("cancel", (e) => { e.preventDefault(); close(); });
    el("playlist-dialog").addEventListener("click", (e) => { if (e.target === el("playlist-dialog")) close(); });
    el("playlist-dialog").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } });
  }
  SB.playlists = { init, openSong, openPicker, getAll: () => copy(lists) };
})(globalThis);
