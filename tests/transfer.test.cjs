const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');
const response = {result:'success',base_code:'USD',time_last_update_unix:1780000000,rates:{USD:1,EUR:.9,GBP:.8,JPY:145,MXN:18}};
async function app() {
  let blob;
  const dom = new JSDOM(fs.readFileSync(require.resolve('../index.html'),'utf8'), {url:'https://example.test/currency/',runScripts:'dangerously',beforeParse(w){
    w.fetch=async()=>({ok:true,json:async()=>response});w.scrollTo=()=>{};
    w.URL.createObjectURL=value=>{blob=value;return 'blob:synthetic';};w.URL.revokeObjectURL=()=>{};
    w.HTMLAnchorElement.prototype.click=()=>{};
  }});
  const w=dom.window;
  await new Promise(resolve=>w.addEventListener('load',resolve));await w.fetchRates();
  const read=blob=>new Promise((resolve,reject)=>{const reader=new w.FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsText(blob);});
  const exported=async()=>{w.document.querySelector('#exportJsonBtn').click();return JSON.parse(await read(blob));};
  const imported=async value=>{
    const input=w.document.querySelector('#importFile');
    Object.defineProperty(input,'files',{configurable:true,value:[new w.File([JSON.stringify(value)],'synthetic-backup.json',{type:'application/json'})]});
    const notice=w.document.querySelector('#toast');notice.textContent='';
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{observer.disconnect();reject(Error('Import did not report a result'));},1000);
      const observer=new w.MutationObserver(()=>{if(notice.textContent){clearTimeout(timer);observer.disconnect();resolve();}});
      observer.observe(notice,{childList:true,characterData:true,subtree:true});
      input.dispatchEvent(new w.Event('change',{bubbles:true}));
    });
    return notice.textContent;
  };
  return {w,dom,exported,imported};
}
test('native JSON export/import round trip retains settings and cached rates',async()=>{
  const {w,dom,exported,imported}=await app();
  try {
    w.document.querySelector('#amountInput').value='123.45';w.document.querySelector('#amountInput').dispatchEvent(new w.Event('input'));
    w.document.querySelector('#vatRate').value='20';w.document.querySelector('#vatRate').dispatchEvent(new w.Event('input'));
    const backup=await exported();assert.equal(backup.app,'TravelFX');assert.equal(backup.version,1);
    assert.match(await imported(backup),/Backup imported/);
    assert.deepEqual(JSON.parse(w.localStorage.getItem('travelfx.v1')),backup.state);
    assert.deepEqual(JSON.parse(w.localStorage.getItem('travelfx.rates.v1')),backup.rates);
  } finally {dom.window.close();}
});
test('legacy partial settings and settings-only native backups keep their existing behavior',async()=>{
  const {w,dom,exported,imported}=await app();
  try {
    const rates=w.localStorage.getItem('travelfx.rates.v1');
    assert.match(await imported({state:{selectedCurrency:'JPY',amount:'42'}}),/Backup imported/);
    const partial=await exported();assert.equal(partial.state.selectedCurrency,'JPY');assert.equal(partial.state.taxRate,7.5);
    assert.equal(w.localStorage.getItem('travelfx.rates.v1'),rates);
    assert.match(await imported({...partial,rates:null}),/Backup imported/);
    assert.equal(w.localStorage.getItem('travelfx.rates.v1'),rates);
  } finally {dom.window.close();}
});
test('invalid backup fields are rejected before either saved settings or rates change',async()=>{
  const {w,dom,exported,imported}=await app();
  try {
    const backup=await exported();
    for (const candidate of [
      {...backup,state:{...backup.state,pinned:null}},
      {...backup,state:{...backup.state,selectedCurrency:'UNKNOWN'}},
      {...backup,state:{...backup.state,amount:'999'},rates:{...backup.rates,rates:{USD:1,EUR:'unavailable'}}},
      {...backup,state:{...backup.state,amount:'999'},rates:{...backup.rates,rates:[]}}
    ]) {
      const before=await exported();
      assert.match(await imported(candidate),/Invalid backup file/);
      const after=await exported();assert.deepEqual(after.state,before.state);assert.deepEqual(after.rates,before.rates);
    }
  } finally {dom.window.close();}
});
