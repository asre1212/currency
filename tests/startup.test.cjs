const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM,VirtualConsole}=require('jsdom');
async function app(settings,cachedRates){
  const errors=[],console=new VirtualConsole();console.on('jsdomError',error=>errors.push(error.message));
  const dom=new JSDOM(fs.readFileSync(require.resolve('../index.html'),'utf8'),{url:'https://example.test/currency/',runScripts:'dangerously',virtualConsole:console,beforeParse(w){
    w.scrollTo=()=>{};w.fetch=async()=>{throw Error('synthetic offline');};
    if(settings!==undefined)w.localStorage.setItem('travelfx.v1',settings);
    if(cachedRates!==undefined)w.localStorage.setItem('travelfx.rates.v1',cachedRates);
  }});
  const w=dom.window;await new Promise(resolve=>w.addEventListener('load',resolve));await new Promise(resolve=>setTimeout(resolve,0));
  return {w,dom,errors};
}
test('unreadable saved settings preserve original bytes and keep recovery controls usable',async()=>{
  for(const raw of [JSON.stringify({pinned:null}),'{unfinished',JSON.stringify({selectedCurrency:'UNKNOWN'}),JSON.stringify({taxRate:'unknown'})]){
    const {w,dom,errors}=await app(raw);
    try{
      assert.deepEqual(errors,[]);
      assert.equal(w.localStorage.getItem('travelfx.v1'),raw);
      assert.equal(w.document.querySelector('#settingsRecovery').hidden,false);
      assert.equal(w.document.querySelector('#amountInput').value,'100');
      assert.equal(w.document.querySelector('#statusText').textContent,'Offline');
      assert.equal(typeof w.document.querySelector('#importFile').onchange,'function');
    }finally{dom.window.close();}
  }
});
test('legacy partial saved settings still load without rewriting their original format',async()=>{
 const raw=JSON.stringify({selectedCurrency:'JPY',amount:'41'}),{w,dom,errors}=await app(raw);
 try{
   assert.deepEqual(errors,[]);assert.equal(w.localStorage.getItem('travelfx.v1'),raw);
   assert.equal(w.document.querySelector('#settingsRecovery').hidden,true);
   assert.equal(w.document.querySelector('#amountInput').value,'41');assert.match(w.document.querySelector('#curCode').textContent,/JPY/);
 }finally{dom.window.close();}
});
test('unreadable cached rates are not presented as a usable cached table or rewritten offline',async()=>{
 const raw=JSON.stringify({rates:{USD:1,EUR:'unavailable'},fetched:1}),{w,dom,errors}=await app(undefined,raw);
 try{
   assert.deepEqual(errors,[]);assert.equal(w.localStorage.getItem('travelfx.rates.v1'),raw);
   assert.equal(w.document.querySelector('#statusText').textContent,'Offline');
   assert.match(w.document.querySelector('#ratesMeta').textContent,/No rates yet/);
 }finally{dom.window.close();}
});
