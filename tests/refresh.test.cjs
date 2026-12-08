const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const data={result:'success',base_code:'USD',time_last_update_unix:1780000000,rates:{USD:1,EUR:.9,GBP:.8,JPY:145,MXN:18}};
const response=value=>({ok:true,status:200,json:async()=>value});
async function app(){const dom=new JSDOM(fs.readFileSync(require.resolve('../index.html'),'utf8'),{url:'https://example.test/currency/',runScripts:'dangerously',beforeParse(w){w.scrollTo=()=>{};w.fetch=async()=>response(data);}});const w=dom.window;await new Promise(resolve=>w.addEventListener('load',resolve));await w.fetchRates();return{w,dom};}
test('overlapping refresh callers share one bounded request and restore the refresh control',async()=>{
 const {w,dom}=await app(),resolve=[],requests=[];let calls=0;
 try{
  w.fetch=()=>{calls++;return new Promise(done=>resolve.push(done));};
  requests.push(w.document.querySelector('#refreshBtn').onclick(),w.fetchRates());
  assert.equal(calls,1);assert.equal(w.document.querySelector('#refreshBtn').disabled,true);
  resolve.forEach(done=>done(response({...data,rates:{...data.rates,EUR:.95}})));
  assert.deepEqual(await Promise.all(requests),[true,true]);assert.equal(w.document.querySelector('#refreshBtn').disabled,false);
  assert.equal(JSON.parse(w.localStorage.getItem('travelfx.rates.v1')).rates.EUR,.95);
 }finally{resolve.forEach(done=>done(response(data)));await Promise.allSettled(requests);dom.window.close();}
});
test('base-only provider table cannot replace a usable cached conversion table',async()=>{
 const {w,dom}=await app();try{
  const before=w.localStorage.getItem('travelfx.rates.v1');w.fetch=async()=>response({...data,rates:{USD:1}});
  assert.equal(await w.document.querySelector('#refreshBtn').onclick(),false);
  assert.equal(w.localStorage.getItem('travelfx.rates.v1'),before);assert.equal(w.document.querySelector('#statusText').textContent,'Cached');
 }finally{dom.window.close();}
});
test('missing or out-of-range source timestamps are labeled unknown while usable rates remain usable',async()=>{
 const {w,dom}=await app();try{
  for(const stamp of [null,'unknown',1e20]){w.fetch=async()=>response({...data,time_last_update_unix:stamp});assert.equal(await w.fetchRates(),true);assert.match(w.document.querySelector('#ratesMeta').textContent,/Rates updated —/);assert.equal(JSON.parse(w.localStorage.getItem('travelfx.rates.v1')).providerUpdated,null);}
 }finally{dom.window.close();}
});
test('hung provider request aborts without losing cached rates or leaving Refresh disabled',async()=>{
 const {w,dom}=await app();try{
  const before=w.localStorage.getItem('travelfx.rates.v1'),nativeTimer=w.setTimeout.bind(w);let aborted=false;
  w.setTimeout=(fn,delay,...args)=>nativeTimer(fn,Math.min(delay,5),...args);
  w.fetch=(_url,{signal})=>new Promise((_resolve,reject)=>{signal.addEventListener('abort',()=>{aborted=true;reject(new w.DOMException('Synthetic timeout','AbortError'));});});
  assert.equal(await w.document.querySelector('#refreshBtn').onclick(),false);assert.equal(aborted,true);
  assert.equal(w.localStorage.getItem('travelfx.rates.v1'),before);assert.equal(w.document.querySelector('#refreshBtn').disabled,false);assert.equal(w.document.querySelector('#statusText').textContent,'Cached');
 }finally{dom.window.close();}
});
