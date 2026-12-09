// Run with: CHROMIUM_PATH=/path/to/chromium node tests/service-worker-ui.cjs
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
let unavailable = false, candidate = false, failedCore = false;
const root = path.resolve(__dirname, '..');
const mime = {'.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml'};
const server = http.createServer((req, res) => {
  const requested = new URL(req.url, 'http://localhost').pathname;
  if (requested === '/sibling/' || requested === '/sibling/index.html') {
    res.writeHead(200, {'Content-Type':'text/html','Cache-Control':'no-store'});
    res.end('<title>synthetic sibling</title><script>navigator.serviceWorker.register("./sw.js")</script>');return;
  }
  if (requested === '/sibling/sw.js') {
    res.writeHead(200, {'Content-Type':'text/javascript','Cache-Control':'no-store'});
    res.end(`self.addEventListener('install',e=>{e.waitUntil(caches.open('sibling-v1').then(c=>c.addAll(['./','./index.html'])));self.skipWaiting();});self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>e.respondWith(fetch(e.request).catch(()=>caches.match(e.request))));`);return;
  }
  if (failedCore && requested === '/currency/manifest.json') {res.writeHead(503);res.end('synthetic temporary failure');return;}
  if (candidate && requested === '/currency/service-worker.js') {
    res.writeHead(200, {'Content-Type':'text/javascript','Cache-Control':'no-store'});
    res.end(fs.readFileSync(path.join(root,'service-worker.js'),'utf8').replace('travelfx-v15','travelfx-v16'));return;
  }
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
    // Use the actual Settings export control and native file input, not a test-only adapter.
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#exportJsonBtn').click()]);
    const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    assert.equal(backup.app, 'TravelFX');assert.equal(backup.version, 1);
    const importFile = async payload => {
      await page.evaluate(() => document.querySelector('#toast').textContent = '');
      await page.locator('#importFile').setInputFiles({name:'synthetic-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});
      await page.waitForFunction(() => !!document.querySelector('#toast').textContent);
      return await page.locator('#toast').innerText();
    };
    const snapshot = () => page.evaluate(() => ({settings:localStorage.getItem('travelfx.v1'),rates:localStorage.getItem('travelfx.rates.v1')}));
    for (const invalid of [
      {...backup,state:{...backup.state,pinned:null}},
      {...backup,state:{...backup.state,amount:'999'},rates:{...backup.rates,rates:{USD:1,EUR:'unavailable'}}}
    ]) {
      const before = await snapshot();
      assert.equal(await importFile(invalid), 'Invalid backup file');
      assert.deepEqual(await snapshot(), before);
    }
    assert.match(await importFile({state:{selectedCurrency:'JPY',amount:'42'}}), /Backup imported/);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('travelfx.v1')).selectedCurrency), 'JPY');
    assert.match(await importFile(backup), /Backup imported/);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('travelfx.v1'))), backup.state);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('travelfx.rates.v1'))), backup.rates);
    await page.locator('#autoBackupButton').click();
    const automatic = {format:'local-auto-backup',version:1,app:'travelfx',seq:0,savedAt:'2026-12-08T00:00:00.000Z',data:{...backup.state,amount:'54'}};
    page.once('dialog', dialog => dialog.accept());
    await page.locator('dialog input[type="file"]').setInputFiles({name:'synthetic-automatic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(automatic))});
    await page.waitForFunction(() => document.querySelector('dialog [role="status"]').textContent === 'Backup restored.');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('travelfx.v1')).amount), '54');
    assert.equal(await page.evaluate(() => localStorage.getItem('auto-backup-files-v2:travelfx')), null);
    await page.getByRole('button', {name:'Close', exact:true}).click();
    await page.evaluate(()=>localStorage.setItem('auto-backup-files-v2:travelfx','{unfinished'));
    await page.locator('#autoBackupButton').click();
    assert.match(await page.locator('dialog').innerText(),/Auto Backup needs attention/);
    await page.evaluate(()=>document.querySelector('dialog [role="status"]').textContent='');
    page.once('dialog',dialog=>dialog.accept());
    await page.locator('dialog input[type="file"]').setInputFiles({name:'synthetic-metadata-recovery.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...automatic,data:{...automatic.data,amount:'63'}}))});
    await page.waitForFunction(()=>document.querySelector('dialog [role="status"]').textContent==='Backup restored.');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('travelfx.v1')).amount),'63');
    assert.equal(await page.evaluate(()=>localStorage.getItem('auto-backup-files-v2:travelfx')),'{unfinished');
    assert.match(await page.locator('dialog').innerText(),/Auto Backup needs attention/);
    await page.getByRole('button',{name:'Close',exact:true}).click();
    await page.evaluate(()=>localStorage.removeItem('auto-backup-files-v2:travelfx'));
    await page.evaluate(automatic => localStorage.setItem('auto-backup-v1:travelfx', JSON.stringify({enabled:false,slots:[{...automatic,data:{...automatic.data,amount:'71'}}]})), automatic);
    await page.reload({waitUntil:'load'});
    await page.locator('.nav button[data-view="settings"]').click();
    await page.locator('#autoBackupButton').click();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', {name:'Restore older app recovery copy',exact:true}).click();
    await page.waitForFunction(() => document.querySelector('dialog [role="status"]').textContent === 'Backup restored.');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('travelfx.v1')).amount), '71');
    assert.equal(await page.evaluate(() => localStorage.getItem('auto-backup-files-v2:travelfx')), null);
    await page.getByRole('button', {name:'Close',exact:true}).click();
    // Exercise the real worker install lifecycle with an independently owned sibling.
    const sibling = await context.newPage();
    await sibling.goto(url.replace('/currency/', '/sibling/'), {waitUntil:'load'});
    await sibling.evaluate(() => navigator.serviceWorker.ready);
    await sibling.reload({waitUntil:'load'});
    const siblingBefore = await sibling.evaluate(async () => ({body:await (await (await caches.open('sibling-v1')).match('./index.html')).text(),scope:(await navigator.serviceWorker.getRegistration()).scope}));
    candidate = true;failedCore = true;
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      await registration.update();
      const worker = registration.installing;
      if (!worker) throw Error('No candidate worker was installed');
      await new Promise((resolve,reject) => {
        const timer = setTimeout(() => reject(Error('Candidate failure timed out')),15000);
        const check = () => {if(worker.state === 'redundant'){clearTimeout(timer);resolve();}};
        worker.addEventListener('statechange',check);check();
      });
    });
    assert.equal(await page.evaluate(() => caches.has('travelfx-v15')), true);
    await context.setOffline(true);
    assert.equal((await page.reload({waitUntil:'load'})).status(), 200);
    assert.equal((await sibling.reload({waitUntil:'load'})).status(), 200);
    await context.setOffline(false);failedCore = false;
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    // Promise-returning waitForFunction predicates can resolve early on this
    // local engine/tooling pair. Await browser state explicitly before offline.
    const activationDeadline = Date.now() + 15000;
    let activated = false;
    while (Date.now() < activationDeadline) {
      activated = await page.evaluate(async () => {
        const keys = await caches.keys(), registration = await navigator.serviceWorker.getRegistration();
        return keys.includes('travelfx-v16') && !keys.includes('travelfx-v15') &&
          registration?.active?.state === 'activated' && navigator.serviceWorker.controller === registration.active;
      });
      if (activated) break;
      await new Promise(resolve => setTimeout(resolve,100));
    }
    assert.equal(activated,true,'Updated shell must be active and controlling before offline verification');
    const siblingAfter = await sibling.evaluate(async () => ({body:await (await (await caches.open('sibling-v1')).match('./index.html')).text(),scope:(await navigator.serviceWorker.getRegistration()).scope}));
    assert.deepEqual(siblingAfter, siblingBefore);
    assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length),2);
    await context.setOffline(true);
    assert.equal((await page.reload({waitUntil:'load'})).status(),200);
    assert.equal((await sibling.reload({waitUntil:'load'})).status(),200);
    await context.setOffline(false);await sibling.close();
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
    console.log(JSON.stringify({result:'pass',viewport:'390x844',checks:['actual entrypoint/worker','failed core install retains healthy shell','successful worker upgrade preserves sibling cache/registration and both offline apps','current automatic and legacy browser recovery without folder access','unreadable-folder metadata keeps actual manual file controls and restore success','native JSON download/import and legacy partial settings','invalid backup leaves both stores unchanged','Refresh preserves good rates on malformed payload and429','503 healthy navigation fallback','true offline navigation','uncached asset network failure','offline rates JSON','synthetic storage retained','no horizontal overflow','no uncaught page errors','no-cache offline navigation fails explicitly']}));
    await context.close();
  } finally { if(browser) await browser.close();await new Promise(resolve=>server.close(resolve)); }
})().catch(error=>{console.error(error);process.exitCode=1;});
