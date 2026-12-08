// Run with: CHROMIUM_PATH=/path/to/chromium node tests/service-worker-ui.cjs
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
let unavailable = false;
const root = path.resolve(__dirname, '..');
const mime = {'.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml'};
const server = http.createServer((req, res) => {
  const requested = new URL(req.url, 'http://localhost').pathname;
  if (unavailable && (requested === '/currency/' || requested === '/currency/index.html')) {
    res.writeHead(503, {'Content-Type': 'text/plain'}); res.end('unavailable'); return;
  }
  const file = path.join(root, requested.replace(/^\/currency\//, '') || 'index.html');
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404);res.end();return; }
  res.writeHead(200, {'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store'});res.end(fs.readFileSync(file));
});
(async () => {
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox']});
    const context = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'allow'});
    await context.route('https://**/*', route => route.abort());
    await context.addInitScript(() => {
      const nativeFetch = window.fetch.bind(window);
      window.__networkFetch = nativeFetch;
      window.fetch = (request, options) => {
        if (!String(request).includes('open.er-api.com')) return nativeFetch(request, options);
        const rates = window.__rateMode === 'malformed' ? {USD:1, EUR:'invalid'} : {USD:1,EUR:.9,GBP:.8,JPY:145,MXN:18};
        return Promise.resolve(new Response(JSON.stringify({result:'success',base_code:'USD',time_last_update_unix:1780000000,rates}), {status: window.__rateMode === 'limited' ? 429 : 200, headers: {'Content-Type':'application/json'}}));
      };
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const url = `http://127.0.0.1:${server.address().port}/currency/`;
    await page.goto(url, {waitUntil: 'load'});
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload({waitUntil: 'load'});
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.locator('.nav button[data-view="settings"]').click();
    assert.match(await page.locator('#ratesMeta').innerText(), /Last checked.*Rates updated/s);
    await page.waitForFunction(() => !!localStorage.getItem('travelfx.rates.v1'));
    const saved = await page.evaluate(() => {localStorage.setItem('review-sentinel','synthetic');return localStorage.getItem('travelfx.rates.v1');});
    for (const mode of ['malformed', 'limited']) {
      await page.evaluate(mode => window.__rateMode = mode, mode);
      await page.locator('#refreshBtn').click();
      await page.waitForFunction(() => document.querySelector('#statusText').textContent === 'Cached');
      assert.equal(await page.evaluate(() => localStorage.getItem('travelfx.rates.v1')), saved);
    }
    unavailable = true;
    const fallback = await page.reload({waitUntil:'load'});
    assert.equal(fallback.status(),200);
    assert.match(await page.title(), /TravelFX/);
    await context.setOffline(true);
    assert.equal((await page.reload({waitUntil:'load'})).status(),200);
    assert.equal(await page.evaluate(() => localStorage.getItem('review-sentinel')), 'synthetic');
    assert.equal(await page.evaluate(async () => {try {await window.__networkFetch('./uncached.js');return false;}catch{return true;}}),true);
    assert.equal(await page.evaluate(async () => (await (await window.__networkFetch('https://open.er-api.com/v6/latest/USD')).json()).result),'error');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    assert.deepEqual(errors,[]);
    await page.evaluate(async () => {for (const key of await caches.keys()) if(key.startsWith('travelfx-')) await caches.delete(key);});
    await assert.rejects(page.reload({waitUntil:'load'}));
    console.log(JSON.stringify({result:'pass',viewport:'390x844',checks:['actual entrypoint/worker','Refresh preserves good rates on malformed payload and429','503 healthy navigation fallback','true offline navigation','uncached asset network failure','offline rates JSON','synthetic storage retained','no horizontal overflow','no uncaught page errors','no-cache offline navigation fails explicitly']}));
    await context.close();
  } finally { if(browser) await browser.close();await new Promise(resolve=>server.close(resolve)); }
})().catch(error=>{console.error(error);process.exitCode=1;});
