const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const root = path.resolve(__dirname, '..');
const allowed = new Set(['index.html','auto-backup-files.js','manifest.json','icon.svg','favicon-32.png']);
const seed = {pinned:['EUR','JPY'],selectedCurrency:'EUR',direction:'USD2FX',amount:'137',pinAmount:'50',taxRate:7.5,vatRate:0,defTaxRate:7.5,defVat:0};
const chosen = {...seed,amount:'201'};
const rateSeed = {rates:{USD:1,EUR:.9,JPY:145},providerUpdated:1780000000000,fetched:1780000000000};
const server = http.createServer((req,res) => {
  const relative = new URL(req.url,'http://localhost').pathname.replace(/^\/currency\//,'') || 'index.html';
  if (!allowed.has(relative)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200,{'Content-Type':relative.endsWith('.html')?'text/html':relative.endsWith('.js')?'text/javascript':'application/octet-stream','Cache-Control':'no-store'});
  res.end(fs.readFileSync(path.join(root,relative)));
});
(async () => {
  let browser; const results = [];
  try {
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
    const modes = process.env.AUTO_VIEW_BASELINE ? ['render'] : process.env.AUTO_RESTORE_BASELINE ? ['discard'] : ['normal','throw','discard','corrupt','rollback','read','verify-read','file-normal','file-discard','render'];
    for (const width of [320,390]) for (const mode of modes) {
      const context = await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
      let committedProof = null;
      try {
        await context.route('https://**/*',route => route.abort());
        await context.addInitScript(({seed,chosen,rateSeed}) => {
          if (!localStorage.getItem('review-auto-seeded')) {
          localStorage.setItem('travelfx.v1',JSON.stringify(seed));
          localStorage.setItem('travelfx.rates.v1',JSON.stringify(rateSeed));
          localStorage.setItem('auto-backup-v1:travelfx',JSON.stringify({enabled:false,slots:[{format:'local-auto-backup',version:1,app:'travelfx',seq:0,savedAt:'2026-12-08T00:00:00Z',data:chosen}]}));
          localStorage.setItem('review-auto-seeded','yes');
          }
          window.fetch = async () => { throw Error('Synthetic offline'); };
        },{seed,chosen,rateSeed});
        const page = await context.newPage(), errors = [];
        page.setDefaultTimeout(4000); page.on('pageerror',error => errors.push(error.message));
        await page.goto('http://127.0.0.1:'+server.address().port+'/currency/',{waitUntil:'load'});
        await page.waitForFunction(() => document.querySelector('#statusText').textContent === 'Cached');
        await page.locator('.nav button[data-view="settings"]').click();
        await page.locator('#autoBackupButton').click();
        await page.evaluate(mode => {
          const get=Storage.prototype.getItem,set=Storage.prototype.setItem;
          window.reviewMode=mode;window.reviewWrites=0;
          window.reviewRaw=key=>get.call(localStorage,key);
          Storage.prototype.getItem=function(key){if(key==='travelfx.v1'&&(window.reviewMode==='read'||window.reviewMode==='verify-read'&&window.reviewWrites>0))throw new DOMException('Synthetic unavailable','SecurityError');return get.call(this,key);};
          Storage.prototype.setItem=function(key,value){
            if(key!=='travelfx.v1')return set.call(this,key,value);
            window.reviewWrites++;
            if(window.reviewMode==='throw'||window.reviewMode==='rollback'&&window.reviewWrites>1)throw new DOMException('Synthetic quota','QuotaExceededError');
            if(window.reviewMode==='discard')return;
            if(['corrupt','rollback'].includes(window.reviewMode)&&window.reviewWrites===1)return set.call(this,key,'{}');
            return set.call(this,key,value);
          };
        },mode.startsWith('file-')?mode.slice(5):mode);
        if(mode==='render')await page.evaluate(()=>{window.render=()=>{throw Error('Synthetic postcommit view failure');};});
        const before = await page.evaluate(() => ({state:window.reviewRaw('travelfx.v1'),rates:window.reviewRaw('travelfx.rates.v1'),legacy:window.reviewRaw('auto-backup-v1:travelfx')}));
        const restore = async () => {
          page.once('dialog',dialog=>dialog.accept());
          if(mode.startsWith('file-')) {
            await page.locator('dialog input[type="file"]').setInputFiles({name:'synthetic-current-auto.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'local-auto-backup',version:1,app:'travelfx',seq:2,savedAt:'2026-12-08T00:00:00Z',data:chosen}))});
          } else await page.getByRole('button',{name:'Restore older app recovery copy',exact:true}).click();
        };
        await restore();
        const notice = page.locator('dialog [role="status"]');
        await page.waitForFunction(() => Boolean(document.querySelector('dialog [role="status"]').textContent));
        const message = await notice.textContent();
        if(mode==='normal'||mode==='file-normal'||mode==='render'){
          if(mode==='render'){
            committedProof=await page.evaluate(()=>({savedAmount:JSON.parse(window.reviewRaw('travelfx.v1')).amount,modelAmount:state.amount,viewAmount:document.querySelector('#amountInput').value,writes:window.reviewWrites}));
            assert.deepEqual(committedProof,{savedAmount:'201',modelAmount:'201',viewAmount:'137',writes:1});
            assert.match(message,/Backup restored\..*view could not refresh.*Reload/i);
          }else assert.equal(message,'Backup restored.');
          assert.deepEqual(JSON.parse(await page.evaluate(()=>window.reviewRaw('travelfx.v1'))),chosen);
          if(mode==='render'){
            assert.equal(await page.evaluate(()=>state.amount),'201');
            await page.getByRole('button',{name:'Close',exact:true}).click();
            await page.reload({waitUntil:'load'});
            await page.waitForFunction(()=>document.querySelector('#amountInput').value==='201');
            await page.evaluate(()=>window.reviewRaw=key=>localStorage.getItem(key));
          }
          assert.equal(await page.locator('#amountInput').inputValue(),'201');
        } else {
          assert.doesNotMatch(message,/Backup restored\./,'Unverified automatic apply must not claim successful restore');
          assert.equal(await page.locator('#amountInput').inputValue(),'137','Failed apply retains current in-memory settings');
          if(mode==='rollback'||mode==='verify-read'){
            assert.equal(await page.evaluate(()=>window.reviewRaw('travelfx.v1')),mode==='rollback'?'{}':before.state);
            assert.match(message,/could not be saved or fully recovered/i);
          } else {
            assert.equal(await page.evaluate(()=>window.reviewRaw('travelfx.v1')),before.state);
            assert.match(message,mode==='read'?/Could not read saved settings/:/Previous settings kept/);
          }
          if(mode==='read')assert.equal(await page.evaluate(()=>window.reviewWrites),0);
          await page.evaluate(()=>window.reviewMode='normal');
          await restore();
          await page.waitForFunction(()=>document.querySelector('dialog [role="status"]').textContent==='Backup restored.');
          assert.deepEqual(JSON.parse(await page.evaluate(()=>window.reviewRaw('travelfx.v1'))),chosen);
        }
        assert.equal(await page.evaluate(()=>window.reviewRaw('travelfx.rates.v1')),before.rates);
        assert.equal(await page.evaluate(()=>window.reviewRaw('auto-backup-v1:travelfx')),before.legacy);
        assert.deepEqual(errors,[]);
        results.push({width,mode,result:'pass'});
      }catch(error){results.push({width,mode,result:'fail',error:error.message,committedProof});process.exitCode=1;}
      finally{await context.close();}
    }
  } finally {
    if(browser)await browser.close();
    await new Promise(resolve=>server.close(resolve));
    console.log(JSON.stringify(results,null,2));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
