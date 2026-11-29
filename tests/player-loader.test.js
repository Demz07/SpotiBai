const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const source = fs.readFileSync(require('node:path').join(__dirname, '../js/player-loader.js'), 'utf8');
async function setup(t, existing = false) {
  const dom = new JSDOM('<aside id="player-load-notice" hidden></aside><button id="player-load-retry"></button>', { runScripts: 'outside-only', url: 'https://test.example/SpotiBai/' });
  t.after(() => dom.window.close());
  const w = dom.window, timers = new Map(), handlers = {};
  let next = 0, ready = false, retries = 0, failures = 0;
  w.setTimeout = fn => { timers.set(++next, fn); return next; };
  w.clearTimeout = id => timers.delete(id);
  w.SB = { engine: { isReady: () => ready, on: (event, fn) => handlers[event] = fn, retryInitialization: () => retries++ } };
  if (existing) w.YT = { Player() {} };
  w.addEventListener('spotibai:player-unavailable', () => failures++);
  w.eval(source);
  await new Promise(resolve => setImmediate(resolve));
  return { w, timers, el: id => w.document.getElementById(id), fail() { [...timers.values()][0](); }, ready() { ready = true; handlers.ready(); }, get retries() { return retries; }, get failures() { return failures; } };
}
test('player loads asynchronously and times out with actionable help without blocking shell', async t => {
  const s = await setup(t);
  const script = s.w.document.querySelector('script');
  assert.equal(script.async, true);
  assert.equal(s.w.SB.playerLoader.status, 'loading');
  s.fail();
  assert.equal(s.el('player-load-notice').hidden, false);
  assert.equal(s.el('player-load-retry').disabled, false);
  assert.equal(s.failures, 1);
  assert.equal(s.w.SB.playerLoader.status, 'unavailable');
});
test('blocked script can retry, duplicate clicks cannot create multiple requests, and late ready recovers', async t => {
  const s = await setup(t);
  const oldFailure = s.w.document.querySelector('script').onerror;
  oldFailure();
  s.el('player-load-retry').click();
  oldFailure();
  assert.equal(s.w.SB.playerLoader.status, 'loading', 'late failure from an old request cannot cancel retry');
  s.w.SB.playerLoader.retry();
  assert.equal(s.w.document.querySelectorAll('script').length, 1);
  assert.equal(s.timers.size, 1);
  s.ready();
  assert.equal(s.timers.size, 0);
  assert.equal(s.el('player-load-notice').hidden, true);
  assert.equal(s.w.SB.playerLoader.status, 'ready');
});
test('available API initializes without downloading again and a stuck iframe can be retried', async t => {
  const s = await setup(t, true);
  assert.equal(s.w.document.querySelectorAll('script').length, 0);
  assert.equal(s.retries, 1);
  s.fail(); s.el('player-load-retry').click();
  assert.equal(s.retries, 2);
  s.ready();
  assert.equal(s.el('player-load-notice').hidden, true);
});
test('optional remote resources cannot gate DOMContentLoaded', () => {
  const html = fs.readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
  const dom = new JSDOM(html);
  const doc = dom.window.document;
  assert.equal(doc.querySelector('script[src*="youtube.com"]'), null);
  assert.equal(doc.querySelector('link[href*="fonts.googleapis.com/css"]').rel, 'preload');
  assert.ok(html.indexOf('src="js/player-loader.js"') > html.indexOf('src="js/app.js"'));
  dom.window.close();
});
