const assert=require('node:assert/strict'),{chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const root=path.resolve(__dirname,'..'),allowed=new Set(['index.html','auto-backup-files.js','manifest.json','icon.svg','favicon-32.png']);
const server=http.createServer((req,res)=>{const rel=new URL(req.url,'http://localhost').pathname.replace(/^\/currency\//,'')||'index.html';if(!allowed.has(rel)){res.writeHead(404);res.end();return;}res.writeHead(200,{'Content-Type':rel.endsWith('.html')?'text/html':rel.endsWith('.js')?'text/javascript':'application/octet-stream','Cache-Control':'no-store'});res.end(fs.readFileSync(path.join(root,rel)));});
(async()=>{let browser;try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:320,height:844},serviceWorkers:'block'});await context.route('https://**/*',r=>r.abort());
 await context.addInitScript(()=>{
  window.reviewPayload={result:'success',base_code:'USD',time_last_update_unix:1780000000,rates:{USD:1,EUR:.9,GBP:.8,JPY:145,MXN:18}};window.reviewHold=false;
  const response=data=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
  window.fetch=()=>window.reviewFail?Promise.reject(Error('Synthetic offline')):window.reviewHold?new Promise((resolve,reject)=>{window.reviewFinish=data=>resolve(response(data));window.reviewReject=reject;}):Promise.resolve(response(window.reviewPayload));
 });
 const a=await context.newPage(),b=await context.newPage(),errors=[];for(const p of [a,b])p.on('pageerror',e=>errors.push(e.message));
 const url=`http://127.0.0.1:${server.address().port}/currency/`;await a.goto(url,{waitUntil:'load'});await a.waitForFunction(()=>document.querySelector('#statusText').textContent==='Live');await b.goto(url,{waitUntil:'load'});await b.waitForFunction(()=>document.querySelector('#statusText').textContent==='Live');
 for(const p of [a,b])await p.locator('.nav button[data-view="settings"]').click();
 await a.evaluate(()=>window.reviewHold=true);await a.locator('#refreshBtn').click();await a.waitForFunction(()=>typeof window.reviewFinish==='function');
 await b.evaluate(()=>window.reviewPayload={...window.reviewPayload,time_last_update_unix:1780086400,rates:{...window.reviewPayload.rates,EUR:1.1}});await b.locator('#refreshBtn').click();await b.waitForFunction(()=>!document.querySelector('#refreshBtn').disabled);
 const newest=await b.evaluate(()=>localStorage.getItem('travelfx.rates.v1'));await a.evaluate(()=>window.reviewFinish(window.reviewPayload));await a.waitForFunction(()=>!document.querySelector('#refreshBtn').disabled);
 assert.equal(await a.evaluate(()=>localStorage.getItem('travelfx.rates.v1')),newest,'Delayed older response must not replace the newer saved provider table');
 assert.equal(await a.locator('#statusText').textContent(),'Cached');assert.match(await a.locator('#curRate').textContent(),/1\.10/);
 // A stale tab whose refresh fails still has a newer peer cache available.
 await b.evaluate(()=>window.reviewPayload={...window.reviewPayload,time_last_update_unix:1780172800,rates:{...window.reviewPayload.rates,EUR:1.2}});await b.locator('#refreshBtn').click();await b.waitForFunction(()=>!document.querySelector('#refreshBtn').disabled);
 const peer=await b.evaluate(()=>localStorage.getItem('travelfx.rates.v1'));await a.evaluate(()=>window.reviewFail=true);await a.locator('#refreshBtn').click();await a.waitForFunction(()=>!document.querySelector('#refreshBtn').disabled);
 assert.equal(await a.evaluate(()=>localStorage.getItem('travelfx.rates.v1')),peer);assert.match(await a.locator('#curRate').textContent(),/1\.20/,'Failed stale refresh should use the newer known saved table');
 await a.evaluate(()=>window.reviewFail=false);
 // A deliberate same-page native restore wins over an already pending automatic refresh.
 await a.evaluate(()=>{delete window.reviewFinish;window.reviewHold=true;});await a.locator('#refreshBtn').click();await a.waitForFunction(()=>typeof window.reviewFinish==='function');
 const restored={rates:{USD:1,EUR:1.25,JPY:155},fetched:1700000000000,providerUpdated:1700000000000};
 await a.locator('#importFile').setInputFiles({name:'synthetic-selected-rates.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({rates:restored}))});await a.waitForFunction(()=>document.querySelector('#toast').textContent==='Backup imported ✓');
 const selected=await a.evaluate(()=>localStorage.getItem('travelfx.rates.v1'));await a.evaluate(()=>window.reviewFinish({...window.reviewPayload,time_last_update_unix:1780172800}));await a.waitForFunction(()=>!document.querySelector('#refreshBtn').disabled);
 assert.equal(await a.evaluate(()=>localStorage.getItem('travelfx.rates.v1')),selected,'Chosen rate restore must not be discarded by an older in-flight refresh');assert.deepEqual(JSON.parse(selected),restored);assert.match(await a.locator('#curRate').textContent(),/1\.25/);
 // A pending automatic response in another tab must not discard a deliberate restore.
 for(const failure of [true,false]){
  await a.evaluate(()=>{delete window.reviewFinish;window.reviewHold=true;});await a.locator('#refreshBtn').click();await a.waitForFunction(()=>typeof window.reviewFinish==='function');
  const chosen={rates:{USD:1,EUR:failure?1.35:1.3,JPY:155},fetched:1600000000000,providerUpdated:1600000000000};
  await b.locator('#importFile').setInputFiles({name:'synthetic-peer-chosen-rates.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({rates:chosen}))});await b.waitForFunction(()=>document.querySelector('#toast').textContent==='Backup imported ✓');
  const exact=await b.evaluate(()=>localStorage.getItem('travelfx.rates.v1'));
  if(failure)await a.evaluate(()=>window.reviewReject(Error('Synthetic failed pending refresh')));else await a.evaluate(()=>window.reviewFinish({...window.reviewPayload,time_last_update_unix:1780172800}));
  await a.waitForFunction(()=>!document.querySelector('#refreshBtn').disabled);
  assert.equal(await a.evaluate(()=>localStorage.getItem('travelfx.rates.v1')),exact,'Peer selected restore must survive an older pending automatic response');
  assert.match(await a.locator('#curRate').textContent(),failure?/1\.35/:/1\.30/,'Pending completion uses deliberately selected peer rate even when its source timestamp is older');
 }
 // A new explicit Refresh can update a previously chosen older table.
 await a.evaluate(()=>{window.reviewHold=false;window.reviewPayload={...window.reviewPayload,time_last_update_unix:1780172800,rates:{...window.reviewPayload.rates,EUR:1.4}};});await a.locator('#refreshBtn').click();await a.waitForFunction(()=>!document.querySelector('#refreshBtn').disabled);assert.match(await a.locator('#curRate').textContent(),/1\.40/);assert.equal(await a.locator('#statusText').textContent(),'Live');
 assert.deepEqual(errors,[]);console.log(JSON.stringify({result:'pass',checks:['real two-tab delayed older provider response retains new exact saved table','stale completion displays the newer Cached conversion','failed stale refresh uses newer known peer cache','explicit selected native rate restore wins over pending refresh','cross-tab deliberately older restore wins success and failed pending refresh','new explicit Refresh remains usable','controls restored/no pageerrors'],limits:['mocked provider','optimistic comparison only','no money operation']}));await context.close();
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}})().catch(e=>{console.error(e);process.exitCode=1;});
