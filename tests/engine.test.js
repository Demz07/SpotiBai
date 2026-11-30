const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../js/player-core.js");

const ID = "dQw4w9WgXcQ";
const source = fs.readFileSync(path.join(__dirname, "../js/engine.js"), "utf8");

function setup(options = {}) {
  const players = [];
  const timers = new Map();
  const intervals = new Map();
  const lifecycle = {};
  const docEvents = {};
  const document = { hidden: false, getElementById() { return null; }, addEventListener(type, fn) { docEvents[type] = fn; } };
  let now = 10000;
  let timerId = 0;
  const states = { PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5, ENDED: 0 };
  class Player {
    constructor(element, options) {
      // Omitting videoId is supported; explicitly passing undefined is not.
      if (Object.hasOwn(options, "videoId")) this.validate(options.videoId);
      this.options = options;
      this.calls = [];
      this.state = -1;
      this.id = null;
      this.time = 0;
      this.duration = 180;
      players.push(this);
    }
    validate(value) {
      if (!core.isVideoId(value)) throw new Error("Invalid video id");
    }
    loadVideoById(value) {
      this.validate(typeof value === "object" ? value.videoId : value);
      this.id = typeof value === "object" ? value.videoId : value;
      this.calls.push(["load", value]);
    }
    cueVideoById(value) {
      this.validate(value);
      this.id = value;
      this.calls.push(["cue", value]);
    }
    playVideo() { this.calls.push(["play"]); }
    getPlayerState() { return this.state; }
    pauseVideo() { this.calls.push(["pause"]); this.state = states.PAUSED; }
    stopVideo() { this.calls.push(["stop"]); this.state = -1; }
    seekTo(time) { this.time = time; }
    getCurrentTime() { return this.time; }
    getDuration() { return this.duration; }
    getVideoData() { return { video_id: this.id }; }
  }
  const context = vm.createContext({
    PlayerCore: core,
    YT: { Player, PlayerState: states },
    console,
    document,
    Date: class extends Date { static now() { return now; } },
    addEventListener(type, fn) { lifecycle[type] = fn; },
    setInterval(fn) { intervals.set(++timerId, fn); return timerId; },
    clearInterval(id) { intervals.delete(id); },
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(source, context);
  context.onYouTubeIframeAPIReady();
  if (!options.notReady) players.forEach((player) => player.options.events.onReady());
  return {
    engine: context.SB.engine,
    apiReady: context.onYouTubeIframeAPIReady,
    players,
    timers,
    intervals,
    document,
    lifecycle,
    docEvents,
    advance(ms = 4000) { now += ms; },
    state(value, notify = true) {
      players[0].state = value;
      if (notify) players[0].options.events.onStateChange({ data: value });
    },
    poll() { for (const fn of [...intervals.values()]) fn(); },
    tick() {
      const [id, fn] = timers.entries().next().value;
      timers.delete(id);
      fn();
    },
  };
}

test("YouTube players boot without an undefined videoId", () => {
  const { engine, players } = setup();
  assert.equal(engine.isReady(), true);
  assert.equal(players.length, 2);
  for (const player of players) {
    assert.equal(Object.hasOwn(player.options, "videoId"), false);
    assert.equal(player.calls.length, 0);
  }
});

test("valid IDs can be cued, played and reloaded by the stall watchdog", () => {
  const { engine, players, tick } = setup();
  const player = players[0];
  engine.load(ID, { autoplay: false });
  assert.deepEqual(player.calls, [["cue", ID]]);
  player.calls.length = 0;
  engine.load(ID);
  assert.deepEqual(player.calls, [["load", ID], ["play"]]);
  tick(); // nudge
  tick(); // reconnect using object syntax
  const reconnect = player.calls.find((call) => typeof call[1] === "object");
  assert.equal(reconnect[1].videoId, ID);
  assert.equal(reconnect[1].startSeconds, 0);
});

test("malformed IDs never reach YouTube, and report the normal invalid-parameter error", () => {
  const { engine, players } = setup();
  const errors = [];
  engine.on("error", (payload) => errors.push(payload));
  const invalid = [undefined, null, "", "bad-id", `${ID}extra`, `https://youtu.be/${ID}`, `RD${ID}`, 123, {}, { videoId: ID }];
  for (const autoplay of [false, true]) {
    for (const value of invalid) {
      const seq = engine.load(value, { autoplay });
      assert.equal(engine.currentId, null);
      assert.equal(errors.at(-1).code, 2);
      assert.equal(errors.at(-1).seq, seq);
      engine.play();
      engine.toggle();
    }
  }
  assert.equal(errors.length, invalid.length * 2);
  assert.equal(players[0].calls.length, 0);
  engine.load(ID, { autoplay: false });
  assert.equal(engine.currentId, ID);
  assert.deepEqual(players[0].calls, [["cue", ID]]);
});

test("lost ENDED is detected without animation frames, even when the hidden player's clock resets to zero", () => {
  const { engine, players, intervals, document, advance, state, poll } = setup();
  const completions = [];
  engine.on("ended", (event) => completions.push(event.seq));
  engine.load(ID);
  state(1);
  document.hidden = true;
  advance();
  state(0, false); // The IFrame's event was lost; actual state remains observable.
  players[0].time = 0;
  assert.equal(engine.endedFallbackDue(), true);
  poll();
  assert.deepEqual(completions, [engine.seq]);
  assert.equal(intervals.size, 0);
  state(0); // Late real event must not advance again.
  assert.equal(completions.length, 1);
});

test("completion never uses wall-time/near-end guesses, stale video state or an unplayed load", () => {
  const { engine, players, advance, state, poll } = setup();
  let completions = 0;
  engine.on("ended", () => completions++);
  engine.load(ID);
  advance(9999999);
  state(0, false);
  poll();
  assert.equal(completions, 0, "new/unplayed video must not inherit an old ENDED state");
  state(1);
  players[0].time = 180;
  poll();
  assert.equal(completions, 0, "duration boundary while PLAYING is not completion");
  players[0].id = "UqyT8IEBkvY";
  state(0, false);
  poll();
  assert.equal(completions, 0, "reported video must match this load");
  players[0].id = ID;
  poll();
  assert.equal(completions, 1);
});

test("visibility/pageshow/resume reconcile a missed completion after page suspension", () => {
  for (const event of ["visibilitychange", "pageshow", "resume"]) {
    const { engine, state, advance, lifecycle, docEvents } = setup();
    let completions = 0;
    engine.on("ended", () => completions++);
    engine.load(ID);
    state(1);
    advance();
    state(0, false);
    (lifecycle[event] || docEvents[event])();
    assert.equal(completions, 1, event);
  }
});

test("repeat-one replay can finish again on the same load without duplicate completions", () => {
  const { engine, state } = setup();
  let completions = 0;
  engine.on("ended", () => { completions++; engine.seekSeconds(0); engine.play(); });
  engine.load(ID);
  state(1);
  state(0);
  state(0);
  assert.equal(completions, 1);
  state(1); // Actual repeat playback starts, not just another play request.
  state(0);
  assert.equal(completions, 2);
  engine.stop();
});

test("autoplay blocking stops retry/skip loops, preserves the song and allows a later play gesture", () => {
  const { engine, players, timers, intervals, state } = setup();
  const blocked = [];
  const errors = [];
  engine.on("blocked", (event) => blocked.push(event));
  engine.on("error", (event) => errors.push(event));
  engine.load(ID);
  const seq = engine.seq;
  players[0].options.events.onAutoplayBlocked();
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0].seq, seq);
  assert.equal(blocked[0].reason, "autoplay");
  assert.equal(timers.size, 0);
  assert.equal(intervals.size, 0);
  assert.equal(errors.length, 0);
  assert.equal(engine.currentId, ID);
  engine.play();
  state(1);
  assert.equal(engine.seq, seq, "Resume does not replace/restart the queue");
  assert.equal(intervals.size, 1);
  engine.stop();
  assert.equal(intervals.size, 0);
});

test("hidden-page startup stalls do not burn through the queued songs", () => {
  const { engine, document, tick, timers, intervals } = setup();
  const blocked = [];
  const errors = [];
  engine.on("blocked", (event) => blocked.push(event));
  engine.on("error", (event) => errors.push(event));
  document.hidden = true;
  engine.load(ID);
  tick(); // One bounded nudge.
  tick(); // Wait for a gesture rather than claiming the song is broken.
  assert.equal(blocked[0].reason, "background");
  assert.equal(engine.currentId, ID);
  assert.equal(errors.length, 0);
  assert.equal(timers.size, 0);
  assert.equal(intervals.size, 0);
});

test("explicit/OS pause stops monitoring and lifecycle events never force playback", () => {
  const { engine, players, state, poll, docEvents, timers, intervals } = setup();
  engine.load(ID);
  state(1);
  state(2, false); // Browser lost PAUSED event during a lifecycle transition.
  const reported = [];
  engine.on("state", (event) => reported.push(event.state));
  docEvents.visibilitychange();
  assert.equal(reported.at(-1), "paused");
  assert.equal(intervals.size, 0);
  const before = players[0].calls.length;
  docEvents.resume();
  poll();
  assert.equal(players[0].calls.length, before);
  engine.load(ID);
  engine.pause(); // Also cancels pending/buffering autoplay.
  assert.equal(timers.size, 0);
  assert.equal(intervals.size, 0);
  assert.equal(players[0].calls.at(-1)[0], "pause");
});

test("a late old ENDED event cannot skip a newly playing video", () => {
  const { engine, players, state } = setup();
  let completions = 0;
  engine.on("ended", () => {
    completions++;
    engine.load("UqyT8IEBkvY");
    state(1);
  });
  engine.load(ID);
  state(1);
  state(0);
  assert.equal(completions, 1);
  players[0].options.events.onStateChange({ data: 0 }); // getPlayerState is already PLAYING.
  assert.equal(completions, 1);
  assert.equal(engine.currentId, "UqyT8IEBkvY");
  engine.stop();
});

test("hidden handoff reconciles a missed PLAYING event so a later missed ENDED can advance once", () => {
  const { engine, document, advance, state, poll } = setup();
  const starts = [], completions = [];
  engine.on("state", event => { if (event.state === "playing") starts.push(event); });
  engine.on("ended", event => completions.push(event.seq));
  engine.load(ID);
  document.hidden = true;
  state(1, false);
  poll();
  assert.equal(starts.length, 0, "allow the iframe handoff to settle first");
  advance(1500); poll(); poll();
  assert.equal(starts.length, 1);
  advance();
  state(0, false);
  poll();
  assert.deepEqual(completions, [engine.seq]);
  state(0);
  assert.equal(completions.length, 1);
});

test("a hidden next video cued after autoplay load gets only one early handoff retry", () => {
  const { engine, players, state, document, advance, poll } = setup();
  engine.load(ID);
  document.hidden = true;
  const initial = players[0].calls.filter(c => c[0] === "play").length;
  state(5);
  assert.equal(players[0].calls.filter(c => c[0] === "play").length, initial + 1);
  state(5); advance(); poll(); poll();
  assert.equal(players[0].calls.filter(c => c[0] === "play").length, initial + 1);
});

test("a missed CUED callback can be retried from the monitor without animation frames", () => {
  const { engine, players, state, advance, poll } = setup();
  engine.load(ID);
  const initial = players[0].calls.length;
  state(5, false);
  poll();
  assert.equal(players[0].calls.length, initial, "do not retry before the handoff grace period");
  advance(1500); poll();
  assert.deepEqual(players[0].calls.at(-1), ["play"]);
  const retried = players[0].calls.length;
  poll(); poll();
  assert.equal(players[0].calls.length, retried);
});

test("handoff retries never override cue-only loads, explicit pause, autoplay rejection or stale video ids", () => {
  for (const mode of ["cue", "pause", "blocked", "stale"]) {
    const { engine, players, state, advance, poll, docEvents } = setup();
    engine.load(ID, { autoplay: mode !== "cue" });
    if (mode === "pause") engine.pause();
    if (mode === "blocked") players[0].options.events.onAutoplayBlocked();
    if (mode === "stale") players[0].id = "OPf0YbXqDm0";
    const before = players[0].calls.length;
    state(5); advance(); poll(); docEvents.visibilitychange();
    assert.equal(players[0].calls.length, before, mode);
  }
});


test("duplicate API callbacks cannot create extra players", () => {
  const { players, apiReady } = setup();
  apiReady(); apiReady();
  assert.equal(players.length, 2);
});

test("retrying a blocked initialization ignores late callbacks from discarded players", () => {
  const { engine, players } = setup({ notReady: true });
  const old = players[0];
  const states = [];
  engine.on("state", event => states.push(event));
  engine.retryInitialization();
  assert.equal(players.length, 4);
  old.options.events.onReady();
  old.options.events.onStateChange({ data: 1 });
  assert.equal(engine.isReady(), false);
  assert.equal(states.length, 0);
  players[2].options.events.onReady();
  assert.equal(engine.isReady(), true);
  engine.retryInitialization();
  assert.equal(players.length, 4, "ready players must never be destroyed by Retry");
});

test('loading and buffering state include current playback intent/sequence, while explicit pause cancels it immediately',()=>{
  const {engine,state}=setup();const events=[];engine.on('state',e=>events.push(e));
  engine.load(ID);assert.equal(events.at(-1).state,'loading');assert.equal(events.at(-1).seq,engine.seq);assert.equal(events.at(-1).wantsPlay,true);
  state(3);assert.equal(events.at(-1).state,'buffering');assert.equal(events.at(-1).wantsPlay,true);
  engine.pause();assert.equal(events.at(-1).state,'paused');assert.equal(events.at(-1).wantsPlay,false);
  state(3);assert.equal(events.at(-1).wantsPlay,false,'late BUFFERING cannot resurrect a canceled play request');
  engine.load(ID,{autoplay:false});assert.equal(events.at(-1).state,'paused');assert.equal(events.at(-1).wantsPlay,false);
});

test('resume emits loading only when needed; repeated play on an already-playing stream does not leave a spinner stuck',()=>{
  const {engine,state}=setup();const events=[];engine.on('state',e=>events.push(e));engine.load(ID,{autoplay:false});
  engine.play();assert.equal(events.at(-1).state,'loading');state(1);assert.equal(events.at(-1).state,'playing');
  engine.play();assert.equal(events.at(-1).state,'playing');
});
