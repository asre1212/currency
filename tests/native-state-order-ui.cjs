const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const root = path.resolve(__dirname, '..');
const allowed = new Set(['index.html', 'auto-backup-files.js', 'manifest.json', 'icon.svg', 'favicon-32.png']);
const seed = {pinned:['EUR','JPY'],selectedCurrency:'EUR',direction:'USD2FX',amount:'100',pinAmount:'50',taxRate:7.5,vatRate:0,defTaxRate:7.5,defVat:0};
const rates = {rates:{USD:1,EUR:.9,JPY:145},fetched:1780000000000,providerUpdated:1780000000000};
const server = http.createServer((req, res) => {
  const relative = new URL(req.url, 'http://localhost').pathname.replace(/^\/currency\//, '') || 'index.html';
  if (!allowed.has(relative)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {'Content-Type':relative.endsWith('.html')?'text/html':relative.endsWith('.js')?'text/javascript':'application/octet-stream','Cache-Control':'no-store'});
  res.end(fs.readFileSync(path.join(root, relative)));
});
async function start(context, url) {
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(4000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url, {waitUntil:'load'});
  await page.waitForFunction(() => document.querySelector('#statusText').textContent === 'Cached');
  await page.locator('.nav button[data-view="settings"]').click();
  return {page, errors};
}
async function hold(page) {
  await page.evaluate(() => {
    const Native = FileReader, get = Storage.prototype.getItem, set = Storage.prototype.setItem;
    window.reviewReads = [];
    window.reviewRaw = key => get.call(localStorage, key);
    window.FileReader = class {
      readAsText(file) {
        const reader = new Native();
        reader.onload = () => { this.result = reader.result; window.reviewReads.push(() => this.onload?.()); };
        reader.onerror = () => this.onerror?.();
        reader.readAsText(file);
      }
    };
    Storage.prototype.getItem = function(key) {
      if (window.reviewReadFailure && key === 'travelfx.v1') throw new DOMException('Synthetic unavailable storage', 'SecurityError');
      return get.call(this, key);
    };
    Storage.prototype.setItem = function(key, value) {
      if (window.reviewWriteFailure && key === 'travelfx.v1') throw new DOMException('Synthetic quota', 'QuotaExceededError');
      return set.call(this, key, value);
    };
  });
}
async function select(page, data) {
  await page.locator('#importFile').setInputFiles({name:'synthetic-native.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await page.waitForFunction(() => window.reviewReads.length === 1);
}
async function raw(page) {
  return page.evaluate(() => ({state:window.reviewRaw('travelfx.v1'),rates:window.reviewRaw('travelfx.rates.v1')}));
}
(async () => {
  let browser;
  const results = [];
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
    const url = 'http://127.0.0.1:' + server.address().port + '/currency/';
    const cases = process.env.STATE_ORDER_BASELINE ? ['local edit'] : ['local edit','peer edit','failed local draft','read at selection','read at completion','rate-only'];
    for (const width of [280,320,390]) for (const name of cases) {
      const context = await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
      try {
        await context.route('https://**/*', route => route.abort());
        await context.addInitScript(({seed,rates}) => {
          if (!localStorage.getItem('review-seeded')) {
            localStorage.setItem('travelfx.v1', JSON.stringify(seed));
            localStorage.setItem('travelfx.rates.v1', JSON.stringify(rates));
            localStorage.setItem('review-seeded', 'yes');
          }
          window.fetch = async () => { throw Error('Synthetic offline'); };
        }, {seed,rates});
        const {page,errors} = await start(context, url);
        await hold(page);
        if (name === 'read at selection') await page.evaluate(() => window.reviewReadFailure = true);
        const chosenRates = {rates:{USD:1,EUR:1.25,JPY:155},providerUpdated:1600000000000,fetched:1600000000000};
        await select(page, name === 'rate-only' ? {rates:chosenRates} : {state:{...seed,amount:'201'},rates:chosenRates});
        let peer;
        if (name === 'peer edit') {
          peer = (await start(context,url)).page;
          await peer.locator('#defTaxRate').fill('9');
        } else if (['local edit','failed local draft','rate-only'].includes(name)) {
          if (name === 'failed local draft') await page.evaluate(() => window.reviewWriteFailure = true);
          await page.locator('.nav button[data-view="convert"]').click();
          await page.locator('#amountInput').fill('333');
          await page.locator('.nav button[data-view="settings"]').click();
        }
        const before = await raw(page);
        if (name === 'read at completion') await page.evaluate(() => window.reviewReadFailure = true);
        await page.evaluate(() => window.reviewReads.shift()());
        const after = await raw(page);
        assert.equal(after.state,before.state,'A delayed native file must not replace intervening saved settings');
        if (name === 'rate-only') {
          assert.deepEqual(JSON.parse(after.rates),chosenRates);
          assert.equal(await page.locator('#amountInput').inputValue(),'333');
          assert.match(await page.locator('#toast').textContent(),/Backup imported/);
        } else {
          assert.equal(after.rates,before.rates,'A rejected combined file must not partially replace rates');
          assert.match(await page.locator('#toast').textContent(),name.startsWith('read')?/Could not read saved settings/:/Settings changed while the backup was being read/);
          assert.equal(await page.locator('#importFile').inputValue(),'');
          if (name === 'failed local draft') {
            assert.equal(await page.locator('#amountInput').inputValue(),'333');
            const [download] = await Promise.all([page.waitForEvent('download'),page.locator('#exportJsonBtn').click()]);
            assert.equal(JSON.parse(fs.readFileSync(await download.path(),'utf8')).state.amount,'333');
          }
          await page.evaluate(() => { window.reviewReadFailure=false; window.reviewWriteFailure=false; });
          await select(page,{state:{...seed,amount:'201'},rates:chosenRates});
          await page.evaluate(() => window.reviewReads.shift()());
          await page.waitForFunction(() => document.querySelector('#toast').textContent === 'Backup imported ✓');
          assert.equal(JSON.parse((await raw(page)).state).amount,'201','Explicit same-file retry stays usable');
        }
        assert.deepEqual(errors,[]);
        results.push({width,name,result:'pass'});
      } catch (error) {
        results.push({width,name,result:'fail',error:error.message}); process.exitCode=1;
      } finally { await context.close(); }
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    console.log(JSON.stringify(results,null,2));
  }
})().catch(error => { console.error(error); process.exitCode=1; });
