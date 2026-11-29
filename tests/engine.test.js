const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("../js/player-core.js");

const ID = "dQw4w9WgXcQ";
const source = fs.readFileSync(path.join(__dirname, "../js/engine.js"), "utf8");

function setup() {
  const players = [];
  const timers = new Map();
  let timerId = 0;
  const states = { PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5, ENDED: 0 };
  class Player {
    constructor(element, options) {
      // Omitting videoId is supported; explicitly passing undefined is not.
      if (Object.hasOwn(options, "videoId")) this.validate(options.videoId);
      this.options = options;
      this.calls = [];
      this.state = -1;
      players.push(this);
    }
    validate(value) {
      if (!core.isVideoId(value)) throw new Error("Invalid video id");
    }
    loadVideoById(value) {
      this.validate(typeof value === "object" ? value.videoId : value);
      this.calls.push(["load", value]);
    }
    cueVideoById(value) {
      this.validate(value);
      this.calls.push(["cue", value]);
    }
    playVideo() { this.calls.push(["play"]); }
    getPlayerState() { return this.state; }
    getCurrentTime() { return 0; }
  }
  const context = vm.createContext({
    PlayerCore: core,
    YT: { Player, PlayerState: states },
    console,
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(source, context);
  context.onYouTubeIframeAPIReady();
  players.forEach((player) => player.options.events.onReady());
  return {
    engine: context.SB.engine,
    players,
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
