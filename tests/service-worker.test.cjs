const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const shell = 'healthy TravelFX shell';
function harness({cached = true, network = '503', storageUnavailable = false} = {}) {
  const listeners = {}, store = new Map(cached ? [['https://example.test/currency/index.html', new Response(shell)]] : []);
  const key = r => new URL(typeof r === 'string' ? r : r.url, 'https://example.test/currency/').href;
  const cache = {match: async r => store.get(key(r))?.clone(), put: async (r, v) => store.set(key(r), v.clone())};
  let mode = network;
  const context = {URL, Response, location: {origin: 'https://example.test'}, self: {addEventListener: (t, fn) => listeners[t] = fn}, caches: {open: async () => {if(storageUnavailable) throw Error('storage unavailable');return cache;}, match: cache.match}, fetch: async () => {
    if (mode === 'offline') throw Error('offline');
    return new Response(mode === '503' ? 'unavailable' : 'fresh shell', {status: mode === '503' ? 503 : 200});
  }};
  vm.runInNewContext(fs.readFileSync(require.resolve('../service-worker.js'), 'utf8'), context);
  return {store, setNetwork: v => mode = v, request: async (path, navigation = false) => {
    let response;
    listeners.fetch({request: {url: key(path), mode: navigation ? 'navigate' : 'cors'}, respondWith: p => response = p, waitUntil() {}});
    return await response;
  }};
}
test('503 navigation retains and serves the healthy shell, including later offline navigation', async () => {
  const h = harness();
  assert.equal(await (await h.request('./', true)).text(), shell);
  h.setNetwork('offline');
  assert.equal(await (await h.request('./', true)).text(), shell);
  assert.equal(await h.store.get('https://example.test/currency/index.html').clone().text(), shell);
});
test('first-load failure is explicit when no shell is cached', async () => {
  const h = harness({cached: false});
  assert.equal((await h.request('./', true)).status, 503);
  h.setNetwork('offline');
  assert.equal((await h.request('./', true)).type, 'error');
});
test('uncached offline assets fail instead of receiving HTML', async () => {
  const h = harness({network: 'offline'});
  assert.equal((await h.request('./missing.js')).type, 'error');
});
test('successful navigation refreshes the requested shell cache', async () => {
  const h = harness({network: 'success'});
  assert.equal(await (await h.request('./', true)).text(), 'fresh shell');
  h.setNetwork('offline');
  assert.equal(await (await h.request('./', true)).text(), 'fresh shell');
});
test('offline rate API response remains JSON', async () => {
  const h = harness({network: 'offline'});
  const response = await h.request('https://open.er-api.com/v6/latest/USD');
  assert.match(response.headers.get('Content-Type'), /application\/json/);
  assert.equal((await response.json()).result, 'error');
});

test('cache storage failure does not hide healthy navigation or asset responses', async () => {
  const h = harness({network: 'success', storageUnavailable: true});
  assert.equal(await (await h.request('./', true)).text(), 'fresh shell');
  assert.equal(await (await h.request('./script.js')).text(), 'fresh shell');
});
