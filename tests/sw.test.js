const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require('node:path').join(__dirname, '../sw.js'), 'utf8');
function setup({ denied = false, quota = false } = {}) {
  const handlers = {}, stores = new Map(), requests = [], waiting = [];
  const cache = name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const data = stores.get(name);
    return { async match(req) { return data.get(typeof req === 'string' ? new URL(req, 'https://test.example/SpotiBai/sw.js').href : req.url)?.clone(); }, async put(req, res) { if (quota) throw Error('Quota exceeded'); data.set(req.url, res); }, async keys() { return [...data.keys()]; }, async delete(key) { data.delete(key); } };
  };
  let offline = false;
  vm.runInNewContext(source, {
    URL, Request, Response,
    self: { location: new URL('https://test.example/SpotiBai/sw.js'), addEventListener: (event, fn) => handlers[event] = fn },
    caches: { async open(name) { if (denied) throw Error('Denied'); return cache(name); } },
    fetch: async req => { if (offline) throw Error('Offline'); requests.push(req.url); return new Response('network'); },
  });
  return {
    stores, requests, cache, waiting,
    offline() { offline = true; },
    async fetch(url, navigate = false) {
      let response;
      handlers.fetch({ request: { url, method: 'GET', mode: navigate ? 'navigate' : 'cors' }, respondWith(value) { response = value; }, waitUntil(value) { waiting.push(value); } });
      return response;
    },
  };
}
const base = 'https://test.example/SpotiBai/';
test('navigation and assets use the installed shell, never another version or mixed network HTML', async () => {
  const s = setup();
  s.stores.set('spotibai-v24-shell', new Map([[base+'index.html', new Response('old')]]));
  s.stores.set('spotibai-v36-shell', new Map([[base+'index.html', new Response('current')], [base+'js/app.js', new Response('current script')]]));
  assert.equal(await (await s.fetch(base+'?launch=pwa', true)).text(), 'current');
  s.offline();
  assert.equal(await (await s.fetch(base+'index.html', true)).text(), 'current');
  assert.equal(await (await s.fetch(base+'js/app.js')).text(), 'current script');
  assert.equal(s.requests.length, 0);
});
test('missing shell entry and denied cache storage retain network access', async () => {
  for (const denied of [false, true]) {
    const s = setup({ denied });
    assert.equal(await (await s.fetch(base+'js/app.js')).text(), 'network');
  }
});
test('arbitrary same-origin URLs and third-party embeds are not intercepted or cached', async () => {
  const s = setup();
  for (const url of [base+'js/app.js?fresh=1', base+'api/test', 'https://www.youtube.com/iframe_api', 'https://example.org/file']) assert.equal(await s.fetch(url), undefined);
});
test('artwork quota failures do not discard successful responses', async () => {
  const s = setup({ quota: true });
  assert.equal(await (await s.fetch('https://i.ytimg.com/vi/id/default.jpg')).text(), 'network');
  await Promise.all(s.waiting);
});
test('cached artwork survives offline revalidation and keeps worker work alive', async () => {
  const s = setup(), url = 'https://i.ytimg.com/vi/id/default.jpg';
  s.stores.set('spotibai-v36-media', new Map([[url, new Response('cached image')]]));
  s.offline();
  assert.equal(await (await s.fetch(url)).text(), 'cached image');
  assert.equal(s.waiting.length, 1);
  await Promise.all(s.waiting);
});

test('Spotify auth/API requests including bearer-auth metadata never enter caches', async () => {
  const s = setup();
  for (const url of ['https://api.spotify.com/v1/playlists/test','https://accounts.spotify.com/authorize?code=secret','https://accounts.spotify.com/api/token']) assert.equal(await s.fetch(url), undefined);
  assert.equal(s.stores.size, 0);
  for (const asset of ['./js/spotify-import.js','./js/spotify-callback.js','./spotify-callback.html']) assert.ok(source.includes(JSON.stringify(asset)));
});
