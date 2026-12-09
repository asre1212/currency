const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const seed={pinned:['EUR','JPY'],selectedCurrency:'EUR',direction:'USD2FX',amount:'100',pinAmount:'50',taxRate:7.5,vatRate:0,defTaxRate:7.5,defVat:0};
const rates={rates:{USD:1,EUR:.9,JPY:145},fetched:1780000000000,providerUpdated:1780000000000};
const types={'.html':'text/html','.js':'text/javascript','.svg':'image/svg+xml','.json':'application/json','.png':'image/png'};
const server=http.createServer((request,response)=>{
 const relative=new URL(request.url,'http://localhost').pathname.replace(/^\/currency\//,'')||'index.html',file=path.resolve(root,relative);
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){response.writeHead(404);response.end();return;}
 response.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});response.end(fs.readFileSync(file));
});
(async()=>{
 let browser;const results=[];
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  for(const width of [320,390])for(const name of ['quota and discarded write preserve an exportable draft with explicit retry','latest native file wins and canceled or failed reads stay inert','stale settings tab cannot overwrite an intervening saved change']){
   const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});let page;
   try{
    await context.route('https://**/*',route=>route.abort());
    await context.addInitScript(({seed,rates})=>{
     if(!localStorage.getItem('review-seeded')){localStorage.setItem('travelfx.v1',JSON.stringify(seed));localStorage.setItem('travelfx.rates.v1',JSON.stringify(rates));localStorage.setItem('review-seeded','true');}
     window.fetch=async()=>{throw Error('Synthetic offline');};
    },{seed,rates});
    page=await context.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/currency/`,{waitUntil:'load'});
    await page.waitForFunction(()=>document.querySelector('#statusText').textContent==='Cached');
    if(name.startsWith('quota')){
     const original=await page.evaluate(()=>localStorage.getItem('travelfx.v1'));
     await page.evaluate(()=>{
      const original=Storage.prototype.setItem;window.reviewSaveMode='throw';
      Storage.prototype.setItem=function(key,value){if(key==='travelfx.v1'){if(window.reviewSaveMode==='throw')throw new DOMException('Synthetic quota','QuotaExceededError');if(window.reviewSaveMode==='discard')return;}return original.call(this,key,value);};
     });
     for(const mode of ['throw','discard']){
      await page.evaluate(mode=>window.reviewSaveMode=mode,mode);
      await page.locator('#amountInput').fill(mode==='throw'?'137':'138');
      assert.equal(await page.locator('#settingsSaveFailure').isVisible(),true,'A refused ordinary settings write needs persistent feedback');
      assert.equal(await page.evaluate(()=>localStorage.getItem('travelfx.v1')),original);
      assert.equal(await page.locator('#amountInput').inputValue(),mode==='throw'?'137':'138');
     }
     await page.locator('.nav button[data-view="settings"]').click();
     const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#exportJsonBtn').click()]);
     assert.equal(JSON.parse(fs.readFileSync(await download.path(),'utf8')).state.amount,'138');
     await page.evaluate(()=>window.reviewSaveMode='normal');
     const retry=page.getByRole('button',{name:'Retry saving',exact:true});
     assert.ok((await retry.boundingBox()).height>=44,'Recovery control must retain the app-sized target');
     await retry.focus();await page.keyboard.press('Enter');
     assert.equal(await page.locator('#settingsSaveFailure').isVisible(),false);
     assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('travelfx.v1')).amount),'138');
     await page.reload({waitUntil:'load'});assert.equal(await page.locator('#amountInput').inputValue(),'138');
    }else if(name.startsWith('latest')){
     await page.locator('.nav button[data-view="settings"]').click();
     await page.evaluate(()=>{
      const Native=window.FileReader;window.reviewReads=[];
      window.FileReader=class{
       readAsText(file){const native=new Native();native.onload=()=>{this.result=native.result;const done=()=>this.onload?.();if(file.name.startsWith('held'))window.reviewReads.push(done);else done();};native.onerror=()=>this.onerror?.();native.readAsText(file);}
      };
     });
     const select=async(name,amount)=>page.locator('#importFile').setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify({state:{amount}}))});
     await select('held-older.json','201');await page.waitForFunction(()=>window.reviewReads.length===1);
     await select('latest.json','202');await page.waitForFunction(()=>JSON.parse(localStorage.getItem('travelfx.v1')).amount==='202');
     await page.evaluate(()=>window.reviewReads.shift()());
     assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('travelfx.v1')).amount),'202','Older completed native read must not replace newer selection');
     await select('held-cancel.json','203');await page.waitForFunction(()=>window.reviewReads.length===1);
     await page.locator('#importFile').dispatchEvent('cancel');await page.evaluate(()=>window.reviewReads.shift()());
     assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('travelfx.v1')).amount),'202');
     await page.evaluate(()=>{window.FileReader=class{readAsText(){this.onerror?.();}};});
     await select('failed-read.json','204');assert.match(await page.locator('#toast').textContent(),/Could not read backup file/);
     assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('travelfx.v1')).amount),'202');
    }else{
     const second=await context.newPage();second.on('pageerror',error=>errors.push(error.message));await second.goto(page.url(),{waitUntil:'load'});
     await page.locator('.nav button[data-view="settings"]').click();await page.locator('#defTaxRate').fill('9');
     const saved=await page.evaluate(()=>localStorage.getItem('travelfx.v1'));
     await second.locator('#amountInput').fill('201');
     assert.equal(await second.evaluate(()=>localStorage.getItem('travelfx.v1')),saved,'Stale settings must not overwrite the other tab');
     assert.equal(await second.locator('#amountInput').inputValue(),'201');
     assert.match(await second.locator('#settingsSaveFailure').textContent(),/Another tab changed/);
     await second.getByRole('button',{name:'Retry saving',exact:true}).click();
     assert.equal(await second.evaluate(()=>localStorage.getItem('travelfx.v1')),saved);
     await second.locator('.nav button[data-view="settings"]').click();
     const [download]=await Promise.all([second.waitForEvent('download'),second.locator('#exportJsonBtn').click()]);
     assert.equal(JSON.parse(fs.readFileSync(await download.path(),'utf8')).state.amount,'201');
     const reload=second.getByRole('button',{name:'Reload latest',exact:true});
     assert.ok((await reload.boundingBox()).height>=44,'Conflict recovery control must retain the app-sized target');
     await reload.focus();await second.keyboard.press('Enter');
     await second.waitForLoadState('load');
     await second.waitForFunction(()=>document.querySelector('#amountInput').value==='100');
     assert.equal(await second.locator('#defTaxRate').inputValue(),'9');
     assert.equal(await second.locator('#settingsSaveFailure').isVisible(),false);await second.close();
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.deepEqual(errors,[]);
    results.push({width,name,result:'pass'});
   }catch(error){results.push({width,name,result:'fail',error:error.message});process.exitCode=1;}
   finally{await context.close();}
  }
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));console.log(JSON.stringify(results,null,2));}
})().catch(error=>{console.error(error);process.exitCode=1;});
