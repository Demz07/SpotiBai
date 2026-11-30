/* Local, independent liked-song snapshots. Liking never controls playback. */
(function (root) {
  "use strict";
  const SB = root.SB = root.SB || {};
  const KEY = "spotibai:likes";
  const el = id => document.getElementById(id);
  const icon = liked => liked
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="m7 12 3 3 7-7" fill="none" stroke="#121212" stroke-width="2"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 8v8m-4-4h8" stroke="currentColor" stroke-width="1.8"/></svg>';
  let App, tracks = [], returnFocus;
  const clean = list => root.PlayerCore.parseSavedQueue(JSON.stringify({ tracks: list }))?.tracks || [];
  const has = id => tracks.some(t => t.id === id);
  function paint(button, track) {
    button._likeTrack = track;
    const liked = has(track?.id);
    button.disabled = !track;
    button.dataset.likeId = track?.id || "";
    button.classList.toggle("is-liked", liked);
    button.setAttribute("aria-pressed", String(liked));
    button.setAttribute("aria-label", `${liked ? "Unlike" : "Like"} ${App.displayCase(track?.title || "song")}`);
    button.title = liked ? "Remove from Liked Songs" : "Save to Liked Songs";
    button.innerHTML = icon(liked);
  }
  function sync() {
    document.querySelectorAll("[data-like-id]").forEach(button => {
      const track = tracks.find(t => t.id === button.dataset.likeId) || App.state.queue.find(t => t.id === button.dataset.likeId) || button._likeTrack;
      if (track) paint(button, track);
    });
    const count = el("liked-count");
    if (count) count.textContent = `${tracks.length} songs`;
    renderCurrent();
  }
  function report(message, kind = "error") {
    App.flash(message);
    el("liked-status").textContent = message;
    el("liked-status").dataset.kind = kind;
  }
  function toggle(track) {
    const selected = clean([track])[0];
    if (!selected) return;
    const wasLiked = has(selected.id);
    if (!wasLiked && tracks.length >= 500) { report("LIKED SONGS LIMIT: 500"); return; }
    const next = wasLiked ? tracks.filter(t => t.id !== selected.id) : [...tracks, selected];
    try { root.localStorage.setItem(KEY, root.PlayerCore.serializeQueue(next, 0)); }
    catch (e) { report("COULD NOT SAVE LIKED SONGS ON THIS DEVICE"); return; }
    tracks = next;
    sync();
    report(wasLiked ? "Song removed from Liked Songs" : "Song added to Liked Songs", "success");
  }
  function makeButton(track) {
    const button = document.createElement("button");
    button.type = "button"; button.className = "like-button";
    paint(button, track);
    button.onclick = event => { event.stopPropagation(); toggle(track); };
    return button;
  }
  function renderCurrent() {
    const button = el("np-like");
    if (!button) return;
    const track = App.state.queue[App.state.currentIndex];
    paint(button, track);
    button.onclick = () => toggle(App.state.queue[App.state.currentIndex]);
  }
  function close() {
    const dialog = el("liked-dialog");
    if (dialog.open) {
      if (dialog.close) dialog.close(); else dialog.removeAttribute("open");
    }
    (returnFocus?.isConnected ? returnFocus : el("library-liked"))?.focus({ preventScroll: true });
  }
  function renderList(focusIndex) {
    const body = el("liked-body"); body.replaceChildren();
    el("liked-description").textContent = `${tracks.length} songs · Saved on this device`;
    el("liked-play").disabled = !tracks.length;
    if (!tracks.length) { const p = document.createElement("p"); p.className = "playlist-empty"; p.textContent = "Like songs with the + button to find them here."; body.append(p); }
    tracks.forEach((track, index) => {
      const row = document.createElement("div"); row.className = "playlist-song";
      const play = document.createElement("button"); play.type = "button"; play.className = "playlist-song-play";
      const art = SB.art.makeImg(track, "liked-art");
      const meta = document.createElement("span"); meta.className = "playlist-song-meta";
      for (const [value, cls] of [[track.title, "playlist-song-title"], [track.artist, "playlist-song-artist"]]) {
        const text = document.createElement("span"); text.className = cls; text.textContent = App.displayCase(value); meta.append(text);
      }
      play.append(art, meta);
      play.onclick = () => { const snapshot = clean(tracks); close(); App.playSavedPlaylist(snapshot, index, "Liked Songs"); };
      const like = makeButton(track);
      like.onclick = event => { event.stopPropagation(); toggle(track); renderList(index); };
      row.append(play, like); body.append(row);
    });
    if (focusIndex !== undefined) (body.querySelectorAll('.like-button')[Math.min(focusIndex, tracks.length - 1)] || el("liked-close")).focus();
  }
  function open() {
    const dialog = el("liked-dialog");
    if (!dialog.open) returnFocus = document.activeElement;
    el("liked-status").textContent = "";
    renderList();
    if (!dialog.open) { if (dialog.showModal) dialog.showModal(); else dialog.setAttribute("open", ""); }
    el("liked-close").focus();
  }
  function init(app) {
    App = app;
    try { tracks = root.PlayerCore.parseSavedQueue(root.localStorage.getItem(KEY))?.tracks || []; } catch (e) {}
    document.querySelectorAll("[data-open-liked]").forEach(button => button.onclick = open);
    el("liked-close").onclick = close;
    el("liked-dialog").addEventListener("cancel", event => { event.preventDefault(); close(); });
    el("liked-dialog").addEventListener("click", event => { if (event.target === el("liked-dialog")) close(); });
    el("liked-play").onclick = () => { const snapshot = clean(tracks); if (snapshot.length) { close(); App.playSavedPlaylist(snapshot, 0, "Liked Songs"); } };
    sync();
  }
  SB.likes = { init, toggle, has, makeButton, renderCurrent, open, getAll: () => clean(tracks) };
})(globalThis);
