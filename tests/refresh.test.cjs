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
test('older known provider response adopts the newer peer cache without replacing its bytes',async()=>{
 const {w,dom}=await app();try{
  const newer={rates:{...data.rates,EUR:1.1},fetched:1780086400123,providerUpdated:1780086400000,source:'live'};
  w.localStorage.setItem('travelfx.rates.v1',JSON.stringify(newer));const raw=w.localStorage.getItem('travelfx.rates.v1');
  w.fetch=async()=>response(data);assert.equal(await w.fetchRates(),false);
  assert.equal(w.localStorage.getItem('travelfx.rates.v1'),raw);assert.equal(w.document.querySelector('#statusText').textContent,'Cached');assert.match(w.document.querySelector('#curRate').textContent,/1\.10/);
 }finally{dom.window.close();}
});
test('equal or unknown source times remain refreshable and future stored times cannot lock out valid refresh',async()=>{
 const {w,dom}=await app();try{
  w.fetch=async()=>response({...data,rates:{...data.rates,EUR:.97}});assert.equal(await w.fetchRates(),true);
  assert.equal(JSON.parse(w.localStorage.getItem('travelfx.rates.v1')).rates.EUR,.97);
  w.localStorage.setItem('travelfx.rates.v1',JSON.stringify({rates:data.rates,providerUpdated:Date.now()+86400000}));
  w.fetch=async()=>response({...data,rates:{...data.rates,EUR:.98}});assert.equal(await w.fetchRates(),true);
  assert.equal(JSON.parse(w.localStorage.getItem('travelfx.rates.v1')).rates.EUR,.98);
  w.fetch=async()=>response({...data,time_last_update_unix:null,rates:{...data.rates,EUR:.99}});assert.equal(await w.fetchRates(),true);
  assert.equal(JSON.parse(w.localStorage.getItem('travelfx.rates.v1')).providerUpdated,null);
 }finally{dom.window.close();}
});
test('failed stale refresh displays a newer known peer cache without writing it again',async()=>{
 const {w,dom}=await app();try{
  const saved={rates:{...data.rates,EUR:1.2},providerUpdated:1780172800000,fetched:1780172800123};
  w.localStorage.setItem('travelfx.rates.v1',JSON.stringify(saved));const raw=w.localStorage.getItem('travelfx.rates.v1');w.fetch=async()=>{throw Error('Synthetic offline');};
  assert.equal(await w.fetchRates(),false);assert.equal(w.localStorage.getItem('travelfx.rates.v1'),raw);assert.match(w.document.querySelector('#curRate').textContent,/1\.20/);assert.equal(w.document.querySelector('#statusText').textContent,'Cached');
 }finally{dom.window.close();}
});

test('mid-refresh peer restore and malformed changed bytes are not overwritten',async()=>{
 const {w,dom}=await app();try{
  for(const raw of [JSON.stringify({rates:{USD:1,EUR:1.3},providerUpdated:1600000000000}),'{synthetic-unfinished']){
   let finish;w.fetch=()=>new Promise(resolve=>finish=resolve);const pending=w.fetchRates();
   w.localStorage.setItem('travelfx.rates.v1',raw);finish(response(data));
   assert.equal(await pending,false);assert.equal(w.localStorage.getItem('travelfx.rates.v1'),raw);assert.equal(w.document.querySelector('#refreshBtn').disabled,false);assert.equal(w.document.querySelector('#statusText').textContent,'Cached');
  }
  w.fetch=async()=>response(data);assert.equal(await w.fetchRates(),true);assert.equal(JSON.parse(w.localStorage.getItem('travelfx.rates.v1')).rates.EUR,.9);
 }finally{dom.window.close();}
});
test('failed pending refresh adopts deliberately older valid peer restore',async()=>{
 const {w,dom}=await app();try{
  let fail;w.fetch=()=>new Promise((_resolve,reject)=>fail=reject);const pending=w.fetchRates();
  const raw=JSON.stringify({rates:{USD:1,EUR:1.35},providerUpdated:1600000000000});w.localStorage.setItem('travelfx.rates.v1',raw);fail(Error('Synthetic offline'));
  assert.equal(await pending,false);assert.equal(w.localStorage.getItem('travelfx.rates.v1'),raw);assert.match(w.document.querySelector('#curRate').textContent,/1\.35/);
 }finally{dom.window.close();}
});
