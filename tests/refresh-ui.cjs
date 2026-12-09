const assert=require('node:assert/strict'),{chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const root=path.resolve(__dirname,'..'),types={'.html':'text/html','.js':'text/javascript','.json':'application/json','.png':'image/png','.svg':'image/svg+xml'};
const server=http.createServer((req,res)=>{const rel=new URL(req.url,'http://localhost').pathname.replace(/^\/currency\//,'')||'index.html',file=path.resolve(root,rel);if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(fs.readFileSync(file));});
(async()=>{let browser;try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});await context.route('https://**/*',r=>r.abort());
 await context.addInitScript(()=>{
  window.__rateMode='good';window.__fetchCount=0;window.__abortCount=0;
  const payload={result:'success',base_code:'USD',time_last_update_unix:1780000000,rates:{USD:1,EUR:.9,GBP:.8,JPY:145,MXN:18}};
  const response=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  window.fetch=(_url,options={})=>{window.__fetchCount++;
   if(window.__rateMode==='pending')return new Promise((resolve,reject)=>{window.__finishRate=()=>resolve(response({...payload,rates:{...payload.rates,EUR:.95}}));options.signal?.addEventListener('abort',()=>{window.__abortCount++;reject(new DOMException('Synthetic provider timeout','AbortError'));});});
   return Promise.resolve(response(window.__rateMode==='base'?{...payload,rates:{USD:1}}:payload));
  };
 });
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`http://127.0.0.1:${server.address().port}/currency/`,{waitUntil:'load'});await page.waitForFunction(()=>document.querySelector('#statusText').textContent==='Live');await page.locator('.nav button[data-view="settings"]').click();
 const beforeCount=await page.evaluate(()=>window.__fetchCount);await page.evaluate(()=>window.__rateMode='pending');await page.locator('#refreshBtn').click();assert.equal(await page.locator('#refreshBtn').isDisabled(),true);
 await page.locator('#refreshBtn').evaluate(el=>el.click());assert.equal(await page.evaluate(()=>window.__fetchCount),beforeCount+1);
 await page.evaluate(()=>window.__finishRate());await page.waitForFunction(()=>!document.querySelector('#refreshBtn').disabled);assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('travelfx.rates.v1')).rates.EUR),.95);
 const saved=await page.evaluate(()=>localStorage.getItem('travelfx.rates.v1'));await page.evaluate(()=>window.__rateMode='base');await page.locator('#refreshBtn').click();await page.waitForFunction(()=>document.querySelector('#statusText').textContent==='Cached');assert.equal(await page.evaluate(()=>localStorage.getItem('travelfx.rates.v1')),saved);
 await page.evaluate(()=>window.__rateMode='pending');await page.locator('#refreshBtn').click();await page.waitForFunction(()=>window.__abortCount===1,undefined,{timeout:20000,polling:100});await page.waitForFunction(()=>!document.querySelector('#refreshBtn').disabled);assert.equal(await page.evaluate(()=>localStorage.getItem('travelfx.rates.v1')),saved);
 await page.evaluate(()=>window.__rateMode='good');await page.locator('#refreshBtn').click();await page.waitForFunction(()=>document.querySelector('#statusText').textContent==='Live');assert.deepEqual(errors,[]);
 console.log(JSON.stringify({result:'pass',viewport:'390x844',checks:['actual Refresh duplicate suppression','base-only response retains good cache','real bounded timeout/abort preserves cache and restores controls','successful user retry','no real provider traffic/pageerrors']}));await context.close();
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}})().catch(e=>{console.error(e);process.exitCode=1;});
