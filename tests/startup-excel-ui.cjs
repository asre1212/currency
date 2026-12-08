const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const XLSX=require('xlsx');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const types={'.html':'text/html','.js':'text/javascript','.svg':'image/svg+xml','.json':'application/json','.png':'image/png'};
const server=http.createServer((request,response)=>{
 const relative=new URL(request.url,'http://localhost').pathname.replace(/^\/currency\//,'')||'index.html';
 const file=path.resolve(root,relative);
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){response.writeHead(404);response.end();return;}
 response.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});response.end(fs.readFileSync(file));
});
(async()=>{
 let browser;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  for(const width of [320,390]){
   const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
   await context.route('https://**/*',route=>route.request().url().endsWith('/xlsx.full.min.js')?route.fulfill({path:require.resolve('xlsx/dist/xlsx.full.min.js'),contentType:'text/javascript'}):route.abort());
   const damaged=JSON.stringify({pinned:null,amount:'77'}),badRates=JSON.stringify({rates:{USD:1,EUR:'unavailable'}});
   await context.addInitScript(({damaged,badRates})=>{
    if(!localStorage.getItem('review-seeded')){localStorage.setItem('travelfx.v1',damaged);localStorage.setItem('travelfx.rates.v1',badRates);localStorage.setItem('review-seeded','true');}
    window.fetch=async()=>{throw Error('synthetic offline');};
   },{damaged,badRates});
   const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
   await page.goto(`http://127.0.0.1:${server.address().port}/currency/`,{waitUntil:'load'});
   await page.waitForFunction(()=>document.querySelector('#statusText').textContent==='Offline');
   assert.equal(await page.evaluate(()=>localStorage.getItem('travelfx.v1')),damaged);
   assert.equal(await page.evaluate(()=>localStorage.getItem('travelfx.rates.v1')),badRates);
   assert.equal(await page.locator('#settingsRecovery').isVisible(),true);
   assert.equal(await page.evaluate(()=>XLSX.version),'0.18.5');
   const state={pinned:['EUR','JPY'],selectedCurrency:'EUR',direction:'USD2FX',amount:'123',pinAmount:'100',taxRate:7.5,vatRate:20,defTaxRate:7.5,defVat:20};
   const backup={app:'TravelFX',version:1,state,rates:{rates:{USD:1,EUR:.9,JPY:145},fetched:1780000000000,providerUpdated:1780000000000,source:'live'}};
   await page.locator('.nav button[data-view="settings"]').click();
   await page.evaluate(()=>{
    const original=Storage.prototype.setItem;
    window.restoreStorage=()=>{Storage.prototype.setItem=original;};
    Storage.prototype.setItem=function(key,value){
     if(key==='travelfx.rates.v1')throw new DOMException('Synthetic quota full','QuotaExceededError');
     return original.call(this,key,value);
    };
   });
   await page.locator('#importFile').setInputFiles({name:'synthetic-quota.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
   await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Previous data kept'));
   assert.equal(await page.evaluate(()=>localStorage.getItem('travelfx.v1')),damaged);
   assert.equal(await page.evaluate(()=>localStorage.getItem('travelfx.rates.v1')),badRates);
   assert.equal(await page.evaluate(()=>state.amount),'100');
   assert.equal(await page.locator('#settingsRecovery').isVisible(),true);
   await page.evaluate(()=>window.restoreStorage());
   await page.locator('#importFile').setInputFiles({name:'synthetic-recovery.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
   await page.waitForFunction(()=>document.querySelector('#toast').textContent==='Backup imported ✓');
   assert.equal(await page.locator('#statusText').textContent(),'Cached');
   assert.equal(await page.locator('#settingsRecovery').isVisible(),false);
   assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('travelfx.v1'))),state);
   await page.reload({waitUntil:'load'});
   assert.equal(await page.locator('#settingsRecovery').isVisible(),false);
   assert.equal(await page.locator('#amountInput').inputValue(),'123');
   for(const amount of ['0','12.5']){
    await page.locator('.nav button[data-view="pinned"]').click();await page.locator('#pinAmount').fill(amount);
    await page.locator('.nav button[data-view="settings"]').click();
    const before=await page.evaluate(()=>({state:localStorage.getItem('travelfx.v1'),rates:localStorage.getItem('travelfx.rates.v1')}));
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#exportXlsxBtn').click()]);
    const book=XLSX.read(fs.readFileSync(await download.path()),{type:'buffer'});
    assert.deepEqual(book.SheetNames,['Pinned','All Rates','Settings']);
    const rows=name=>XLSX.utils.sheet_to_json(book.Sheets[name],{header:1});
    assert.equal(rows('Pinned').find(row=>String(row[0]).startsWith('USD basis:'))[0],`USD basis: $${amount}`);
    assert.equal(rows('Pinned').find(row=>row[0]==='EUR')[3],Number(amount)*.9);
    assert.equal(rows('All Rates').find(row=>row[0]==='EUR')[2],.9);
    assert.equal(rows('Settings').find(row=>row[0]==='VAT discount %')[1],20);
    assert.deepEqual(await page.evaluate(()=>({state:localStorage.getItem('travelfx.v1'),rates:localStorage.getItem('travelfx.rates.v1')})),before);
   }
   const before=await page.evaluate(()=>localStorage.getItem('travelfx.v1'));
   await page.evaluate(()=>window.XLSX=undefined);await page.locator('#exportXlsxBtn').click();
   await page.waitForFunction(()=>document.querySelector('#toast').textContent==='Excel library not loaded');
   assert.equal(await page.evaluate(()=>localStorage.getItem('travelfx.v1')),before);
   for(const view of ['convert','pinned','settings']){
    const button=page.locator(`.nav button[data-view="${view}"]`);
    await button.click();
    assert.equal(await page.locator('.switch,.options-toggle,.options-body').count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   }
   assert.ok(await page.locator('.switch-row').count()>0);
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({viewport:`${width}x844`,result:'pass',checks:['damaged startup bytes preserved','quota rollback preserves damaged raw bytes and temporary model','recovery import labels restored rates Cached and reloads','real zero/decimal XLSX download/read','3 worksheet data/settings round trip','missing-library feedback','no pageerrors/overflow']}));
   await context.close();
  }
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
