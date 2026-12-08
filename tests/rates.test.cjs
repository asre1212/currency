const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');
const fixture = {result: 'success', base_code: 'USD', time_last_update_unix: 1780000000, rates: {USD: 1, EUR: .9, GBP: .8, JPY: 145, MXN: 18}};
const json = data => ({ok: true, status: 200, json: async () => data});
async function app() {
  const dom = new JSDOM(fs.readFileSync(require.resolve('../index.html'), 'utf8'), {
    url: 'https://example.test/currency/', runScripts: 'dangerously',
    beforeParse(w) { w.fetch = async () => json(fixture); w.scrollTo = () => {}; }
  });
  const w = dom.window;
  await new Promise(resolve => w.addEventListener('load', resolve));
  // Boot starts an asynchronous rate refresh through the actual HTML entry point.
  await w.fetchRates();
  return {dom, w};
}
test('refresh retains last-known rates on network, HTTP, JSON and malformed provider responses', async () => {
  const {dom, w} = await app();
  try {
    const previous = w.localStorage.getItem('travelfx.rates.v1');
    const cases = [
      async () => { throw Error('offline'); },
      async () => ({ok: false, status: 429}),
      async () => ({ok: false, status: 503}),
      async () => ({ok: true, json: async () => { throw Error('malformed JSON'); }}),
      async () => json({result: 'error'}),
      ...[{}, [], {USD: 1, EUR: 'bad'}, {USD: 1, EUR: 0}, {USD: 1, EUR: -1}, {USD: 2, EUR: .9}].map(rates => async () => json({...fixture, rates})),
      async () => json({...fixture, base_code: 'EUR'})
    ];
    for (const fetch of cases) {
      w.fetch = fetch;
      await w.document.querySelector('#refreshBtn').onclick();
      assert.equal(w.localStorage.getItem('travelfx.rates.v1'), previous);
      assert.equal(w.document.querySelector('#statusText').textContent, 'Cached');
      assert.match(w.document.querySelector('#curRate').textContent, /0\.90/);
    }
  } finally { dom.window.close(); }
});
test('success refresh replaces the rates, records provider time and keeps fetch time distinct', async () => {
  const {dom, w} = await app();
  try {
    w.fetch = async () => json({...fixture, rates: {...fixture.rates, EUR: .95}});
    await w.document.querySelector('#refreshBtn').onclick();
    const saved = JSON.parse(w.localStorage.getItem('travelfx.rates.v1'));
    assert.equal(saved.rates.EUR, .95);
    assert.equal(saved.providerUpdated, fixture.time_last_update_unix * 1000);
    assert.match(w.document.querySelector('#ratesMeta').textContent, /Last checked.*Rates updated/);
    assert.match(w.document.querySelector('#curRate').textContent, /0\.95/);
    assert.equal(w.document.querySelector('a[href="https://www.exchangerate-api.com"]').textContent, 'Rates By Exchange Rate API');
  } finally { dom.window.close(); }
});
