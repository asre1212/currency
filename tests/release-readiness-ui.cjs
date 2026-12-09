const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),old='d2a630b6cb15723552f9962a0696f2c8b3ce8a20',oldFiles=new Map();
let stage='old',navigationFailure=false;
const allowed=new Set(['index.html','service-worker.js','auto-backup-files.js','manifest.json','icon.svg','icon-192.png','icon-512.png','apple-touch-icon.png','favicon-32.png']);
const types={'.html':'text/html','.js':'text/javascript','.svg':'image/svg+xml','.json':'application/json','.png':'image/png'};
// Resolve named prior blobs before browser deadlines; partial clones may fetch them lazily.
for(const relative of allowed)oldFiles.set(relative,execFileSync('git',['show',old+':'+relative],{cwd:root,stdio:['ignore','pipe','ignore']}));
const server=http.createServer((request,response)=>{
 const url=new URL(request.url,'http://localhost');
 if(navigationFailure&&(url.pathname==='/currency/'||url.pathname==='/currency/index.html')){response.writeHead(503);response.end('Synthetic navigation unavailable');return;}
 const relative=url.pathname.replace(/^\/currency\//,'')||'index.html',file=path.resolve(root,relative);
 if(!allowed.has(relative)||!file.startsWith(root+path.sep)){response.writeHead(404);response.end();return;}
 try{
  let bytes;
  if(stage==='old')bytes=oldFiles.get(relative);
  else bytes=fs.readFileSync(file);
  response.writeHead(200,{'Content-Type':types[path.extname(relative)]||'application/octet-stream','Cache-Control':'no-store'});response.end(bytes);
 }catch{response.writeHead(404);response.end();}
});
async function until(page,fn,label){const end=Date.now()+10000;while(Date.now()<end){if(await page.evaluate(fn))return;await new Promise(resolve=>setTimeout(resolve,50));}assert.fail(label);}
(async()=>{
 let browser;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--host-resolver-rules=MAP open.er-api.com ~NOTFOUND, MAP cdnjs.cloudflare.com ~NOTFOUND, MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND']});
  const context=await browser.newContext({viewport:{width:320,height:844}});
  await context.route('https://**/*',route=>route.abort());
  const seed={pinned:['EUR','JPY'],selectedCurrency:'JPY',direction:'FX2USD',amount:'137.5',pinAmount:'12.5',taxRate:8,vatRate:20,defTaxRate:8,defVat:20};
  const cached={rates:{USD:1,EUR:.9,JPY:145},fetched:1780000000000,providerUpdated:1780000000000};
  await context.addInitScript(({seed,cached})=>{
   window.fetch=async()=>{throw Error('Synthetic provider fetch failure');};
   if(!localStorage.getItem('review-seeded')){
    localStorage.setItem('travelfx.v1',JSON.stringify(seed));localStorage.setItem('travelfx.rates.v1',JSON.stringify(cached));
    localStorage.setItem('auto-backup-v1:travelfx',JSON.stringify({enabled:false,slots:[{format:'local-auto-backup',version:1,app:'travelfx',savedAt:'2026-12-08T00:00:00Z',seq:0,data:seed}]}));
    localStorage.setItem('review-seeded','true');
   }
  },{seed,cached});
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  const url=`http://127.0.0.1:${server.address().port}/currency/`;
  await page.goto(url,{waitUntil:'load'});
  await page.evaluate(()=>navigator.serviceWorker.ready);await page.reload({waitUntil:'load'});
  await until(page,async()=>Boolean(navigator.serviceWorker.controller)&&await caches.has('travelfx-v14'),'prior published v14 must control a cached shell');
  assert.equal(await page.locator('#amountInput').inputValue(),'137.5');
  const before=await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage)));
  stage='new';
  await page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update();});
  await until(page,async()=>{
   const r=await navigator.serviceWorker.getRegistration(),keys=await caches.keys();
   if(!keys.includes('travelfx-v15')||keys.includes('travelfx-v14')||r?.active?.state!=='activated'||navigator.serviceWorker.controller!==r.active)return false;
   const html=await(await(await caches.open('travelfx-v15')).match('./index.html')).text();return html.includes('The view could not refresh.');
  },'new exact release must activate, control and cache its own new HTML');
  assert.deepEqual(await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage))),before);
  navigationFailure=true;const fallback=await page.goto(url,{waitUntil:'load'});assert.equal(fallback.status(),200);
  assert.equal(await page.locator('#settingsSaveFailure').count(),1);assert.equal(await page.locator('#amountInput').inputValue(),'137.5');
  assert.equal(await page.locator('#statusText').textContent(),'Cached');
  await context.setOffline(true);const offline=await page.reload({waitUntil:'load'});assert.equal(offline.status(),200);
  assert.equal(await page.locator('#amountInput').inputValue(),'137.5');
  assert.equal(await page.locator('#statusText').textContent(),'Cached');
  assert.deepEqual(await page.evaluate(()=>Object.fromEntries(Object.entries(localStorage))),before);
  await page.locator('.nav button[data-view="settings"]').click();
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#exportJsonBtn').click()]);
  const exported=JSON.parse(fs.readFileSync(await download.path(),'utf8'));assert.deepEqual(exported.state,seed);assert.deepEqual(exported.rates,cached);
  // Real native current round-trip while the new worker is offline, including persisted table.
  await page.locator('#importFile').setInputFiles({name:'synthetic-current.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(exported))});
  await page.waitForFunction(()=>document.querySelector('#toast').textContent==='Backup imported ✓');
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('travelfx.v1'))),seed);
  await page.locator('#autoBackupButton').click();page.once('dialog',dialog=>dialog.accept());
  await page.getByRole('button',{name:'Restore older app recovery copy',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('dialog [role="status"]').textContent==='Backup restored.');
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('travelfx.v1'))),seed);
  assert.equal(await page.evaluate(()=>localStorage.getItem('auto-backup-v1:travelfx')),before['auto-backup-v1:travelfx']);
  await page.getByRole('button',{name:'Close',exact:true}).click();
  // The new picker remains usable from a populated offline journal.
  await page.locator('.nav button[data-view="convert"]').click();await page.locator('#curPickBtn').click();
  assert.equal(await page.locator('#curSearch').evaluate(el=>el===document.activeElement),true);
  await page.keyboard.press('Escape');assert.equal(await page.locator('#curPickBtn').evaluate(el=>el===document.activeElement),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);
  console.log(JSON.stringify({result:'pass',engine:browser.version(),oldCommit:old,oldCache:'travelfx-v14',newCache:'travelfx-v15',checks:['real old published worker to actual new worker','new controller and cached HTML verified','populated settings/rates/legacy recovery bytes preserved','503 navigation startup uses healthy shell','true offline startup with cached conversion','native current download/import roundtrip offline','legacy automatic recovery retains source slots','offline320 keyboard/focus return','no pageerrors/overflow'],limits:['single Chromium engine','no physical device or native folder','no live provider traffic']}));
  await context.close();
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
