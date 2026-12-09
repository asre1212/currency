const assert=require('node:assert/strict'),{chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const root=path.resolve(__dirname,'..'),allowed=new Set(['index.html','auto-backup-files.js','manifest.json','icon.svg','favicon-32.png']);
const server=http.createServer((req,res)=>{const rel=new URL(req.url,'http://localhost').pathname.replace(/^\/currency\//,'')||'index.html';if(!allowed.has(rel)){res.writeHead(404);res.end();return;}res.writeHead(200,{'Content-Type':rel.endsWith('.html')?'text/html':rel.endsWith('.js')?'text/javascript':'application/octet-stream','Cache-Control':'no-store'});res.end(fs.readFileSync(path.join(root,rel)));});
async function enlarge(page){return page.evaluate(()=>{
 const stable=document.createElement('style');stable.textContent='*,*::before,*::after{transition:none!important;animation:none!important}';document.head.append(stable);
 let changed=0;function visit(rules){for(const rule of rules){if(rule.style?.fontSize?.endsWith('px')){rule.style.fontSize=(parseFloat(rule.style.fontSize)*2)+'px';changed++;}if(rule.cssRules)visit(rule.cssRules);}}
 for(const sheet of document.styleSheets){try{visit(sheet.cssRules);}catch{}}
 for(const element of document.querySelectorAll('[style]'))if(element.style.fontSize.endsWith('px')){element.style.fontSize=(parseFloat(element.style.fontSize)*2)+'px';changed++;}
 return changed;
});}
async function layout(page,stage){return page.evaluate(stage=>{
 const issues=[];const nodes=[...document.querySelectorAll('button,input,h1,h2,.header-text,.header .status,.toggle,.cur-pick,.meta-line')];
 for(const el of nodes){if(el.closest('[hidden],[inert]')||!el.getClientRects().length)continue;const r=el.getBoundingClientRect();if(r.width===0||r.height===0)continue;
  if(r.left< -1||r.right>innerWidth+1)issues.push({stage,node:el.id||el.className||el.tagName,reason:'outside viewport',left:r.left,right:r.right});
  if(el.tagName==='BUTTON'&&(el.scrollHeight>el.clientHeight+2||el.scrollWidth>el.clientWidth+2))issues.push({stage,node:el.id||el.className,reason:'button text clipped',scroll:[el.scrollWidth,el.scrollHeight],box:[el.clientWidth,el.clientHeight]});
 }
 for(const text of document.querySelectorAll('.result .k,.result .v,.result .rate-line,.pin-item .val')){
  if(text.closest('[hidden],[inert]')||!text.getClientRects().length)continue;const box=text.getBoundingClientRect();
  let parent=text.parentElement;
  while(parent&&parent!==document.body){const css=getComputedStyle(parent);if(['hidden','clip'].includes(css.overflowX)){const clip=parent.getBoundingClientRect();if(box.left<clip.left-1||box.right>clip.right+1)issues.push({stage,node:text.className,reason:'readable value clipped by parent'});}parent=parent.parentElement;}
 }
 const title=document.querySelector('#curModal.open h3'),close=document.querySelector('#curModal.open #closeCurrencyBtn');
 if(title&&close){const range=document.createRange();range.selectNodeContents(title);const control=close.getBoundingClientRect();for(const text of range.getClientRects())if(text.left<control.right&&text.right>control.left&&text.top<control.bottom&&text.bottom>control.top)issues.push({stage,node:'picker title',reason:'text covered by Close control'});}
 return issues;
},stage);}
(async()=>{let browser;const results=[];try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
 for(const width of [280,320,390])for(const textScale of [1,2]){
  if(process.env.FLOW_WIDTH&&Number(process.env.FLOW_WIDTH)!==width)continue;
  if(process.env.FLOW_SCALE&&Number(process.env.FLOW_SCALE)!==textScale)continue;
  const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});await context.route('https://**/*',r=>r.abort());
  await context.addInitScript(()=>{window.reviewFail=false;window.fetch=async()=>new Response(JSON.stringify(window.reviewFail?{result:'error'}:{result:'success',base_code:'USD',time_last_update_unix:1780000000,rates:{USD:1,EUR:.9,GBP:.8,JPY:145,MXN:18,CAD:1.3}}),{status:window.reviewFail?503:200,headers:{'Content-Type':'application/json'}});});
  const page=await context.newPage(),errors=[];page.setDefaultTimeout(4000);page.on('pageerror',e=>errors.push(e.message));let issues=[];
  try{
   await page.goto(`http://127.0.0.1:${server.address().port}/currency/`,{waitUntil:'load'});await page.waitForFunction(()=>document.querySelector('#statusText').textContent==='Live');
   if(textScale===2){assert.ok(await enlarge(page)>10);assert.equal(await page.locator('#dirUSDtoFX').evaluate(el=>parseFloat(getComputedStyle(el).fontSize)),28);}issues.push(...await layout(page,'convert'));
   await page.locator('#amountInput').fill('12345.67');issues.push(...await layout(page,'larger converted amount'));
   await page.locator('#amountInput').fill('137.5');issues.push(...await layout(page,'edited convert'));const saved=await page.evaluate(()=>localStorage.getItem('travelfx.v1'));
   await page.locator('#curPickBtn').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.activeElement.id==='curSearch');await page.locator('#curSearch').fill('JPY');issues.push(...await layout(page,'picker'));
   await page.keyboard.press('Escape');assert.equal(await page.locator('#amountInput').inputValue(),'137.5');assert.equal(await page.evaluate(()=>localStorage.getItem('travelfx.v1')),saved);assert.equal(await page.evaluate(()=>document.activeElement.id),'curPickBtn');
   await page.locator('.nav button[data-view="pinned"]').click();issues.push(...await layout(page,'pinned'));await page.locator('#addPinBtn').focus();await page.keyboard.press('Enter');await page.locator('#curSearch').fill('CAD');const pin=page.getByRole('button',{name:'Pin CAD',exact:true});await pin.focus();await page.keyboard.press('Space');assert.equal(await page.getByRole('button',{name:'Unpin CAD',exact:true}).count(),1);await page.keyboard.press('Escape');
   await page.locator('.nav button[data-view="settings"]').click();issues.push(...await layout(page,'settings'));
   const before=await page.evaluate(()=>localStorage.getItem('travelfx.v1'));await page.locator('#importFile').setInputFiles({name:'synthetic-invalid.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({state:{pinned:null}}))});await page.waitForFunction(()=>document.querySelector('#toast').textContent==='Invalid backup file');assert.equal(await page.evaluate(()=>localStorage.getItem('travelfx.v1')),before);
   const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#exportJsonBtn').click()]);assert.equal(JSON.parse(fs.readFileSync(await download.path(),'utf8')).state.amount,'137.5');
   await page.evaluate(()=>window.reviewFail=true);await page.locator('#refreshBtn').focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('#statusText').textContent==='Cached');assert.equal(await page.locator('#refreshBtn').isDisabled(),false);issues.push(...await layout(page,'recoverable refresh failure'));
   await page.evaluate(()=>window.reviewFail=false);await page.locator('#refreshBtn').click();await page.waitForFunction(()=>document.querySelector('#statusText').textContent==='Live');assert.deepEqual(errors,[]);
   if(width===280&&textScale===2)await page.screenshot({path:process.env.FLOW_SCREENSHOT||'../currency-phase7-flow.png',fullPage:false});
   results.push({width,textScale,result:issues.length?'layout-fail':'pass',issues});
  }catch(e){if(width===280&&textScale===2)await page.screenshot({path:process.env.FLOW_SCREENSHOT||'../currency-phase7-flow-failure.png',fullPage:false});results.push({width,textScale,result:'flow-fail',error:e.message,issues});process.exitCode=1;}
  finally{await context.close();}
 }
 console.log(JSON.stringify({method:'200% fixture doubles explicit authored stylesheet and inline px font-size declarations through CSSOM; viewport/root units/boxes unchanged; transitions disabled so final font size is measured; not OS text sizing/browser zoom or WCAG certification',results},null,2));if(results.some(r=>r.result!=='pass'))process.exitCode=1;
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}})().catch(e=>{console.error(e);process.exitCode=1;});
