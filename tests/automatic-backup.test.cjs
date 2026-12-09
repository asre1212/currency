const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');
const state = {pinned:['JPY','EUR'],selectedCurrency:'JPY',direction:'FX2USD',amount:'420',pinAmount:'50',taxRate:8,vatRate:10,defTaxRate:8,defVat:10};
const envelope = data => ({format:'local-auto-backup',version:1,app:'travelfx',savedAt:'2026-12-08T00:00:00.000Z',seq:0,data});
async function app(legacy,options={}) {
  let confirms=0,allow=true;
  const source = fs.readFileSync(require.resolve('../'+(options.helper||'auto-backup-files.js')),'utf8');
  const dom = new JSDOM(fs.readFileSync(require.resolve('../index.html'),'utf8'),{url:'https://example.test/currency/',runScripts:'dangerously',beforeParse(w){
    w.fetch=async()=>({ok:false,status:503});w.scrollTo=()=>{};
    if(options.metadata!==undefined)w.localStorage.setItem('auto-backup-files-v2:travelfx',options.metadata);
    if(options.folderSupported){w.showDirectoryPicker=async()=>{throw Error('Synthetic picker not used');};w.indexedDB={open(){throw Error('Synthetic folder handle unavailable');}};}
    if(options.oldConfig)w.localStorage.setItem('auto-backup-v1:travelfx',JSON.stringify(options.oldConfig));
    // jsdom26 omits Blob.text; model the browser API used by the real file input.
    w.File.prototype.text=function(){return new Promise((resolve,reject)=>{const reader=new w.FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsText(this);});};
    w.confirm=()=>{confirms++;return allow;};
    w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    w.HTMLDialogElement.prototype.close=function(){this.open=false;};
    if(legacy)w.localStorage.setItem('auto-backup-v1:travelfx',JSON.stringify({enabled:false,slots:[legacy]}));
    w.eval(source);
  }});
  const w=dom.window;
  await new Promise(resolve=>w.addEventListener('load',resolve));
  w.document.querySelector('#autoBackupButton').click();
  const button = label => [...w.document.querySelectorAll('dialog button')].find(x=>x.textContent===label);
  const settle = async action => {
    const old=w.document.querySelector('dialog [role="status"]').textContent;
    await action();
    for(let i=0;i<50;i++){
      const now=w.document.querySelector('dialog [role="status"]').textContent;
      if(now!==old)return now;
      await new Promise(resolve=>setTimeout(resolve,5));
    }
    throw Error('Restore did not report a result');
  };
  const file = async value => settle(()=>{
    const input=w.document.querySelector('dialog input[type="file"]');
    Object.defineProperty(input,'files',{configurable:true,value:[new w.File([JSON.stringify(value)],'synthetic-auto-backup.json',{type:'application/json'})]});
    return input.onchange();
  });
  return {w,dom,button,file,settle,confirms:()=>confirms,decline:()=>allow=false};
}
test('TravelFX current automatic backup with its existing no-digest contract restores without folder access',async()=>{
  const {w,dom,file,confirms}=await app();
  try {
    assert.equal(await file(envelope(state)),'Backup restored.');
    assert.deepEqual(JSON.parse(w.localStorage.getItem('travelfx.v1')),state);
    assert.equal(confirms(),1);
    assert.equal(w.localStorage.getItem('auto-backup-files-v2:travelfx'),null);
    assert.deepEqual(Object.keys(w.localStorage),['travelfx.v1']);
  }finally{dom.window.close();}
});
test('existing browser recovery copy remains readable without creating new browser backup copies',async()=>{
  const copy=envelope(state),{w,dom,button,settle}=await app(copy);
  try{
    assert.match(w.document.querySelector('dialog').textContent,/Existing recovery copies/);
    assert.equal(await settle(()=>button('Restore older app recovery copy').click()),'Backup restored.');
    assert.deepEqual(JSON.parse(w.localStorage.getItem('travelfx.v1')),state);
    assert.deepEqual(JSON.parse(w.localStorage.getItem('auto-backup-v1:travelfx')).slots,[copy]);
    assert.equal(w.localStorage.getItem('auto-backup-files-v2:travelfx'),null);
  }finally{dom.window.close();}
});
test('invalid automatic-backup settings leave saved state unchanged before confirmation',async()=>{
  const {w,dom,file,confirms}=await app();
  try{
    const before=w.localStorage.getItem('travelfx.v1');
    assert.match(await file(envelope({...state,pinned:null})),/Invalid TravelFX backup/);
    assert.equal(w.localStorage.getItem('travelfx.v1'),before);assert.equal(confirms(),0);
  }finally{dom.window.close();}
});
test('declining a current automatic backup retains saved data',async()=>{
  const {w,dom,decline,confirms}=await app();
  try{
    decline();const input=w.document.querySelector('dialog input[type="file"]');
    Object.defineProperty(input,'files',{configurable:true,value:[new w.File([JSON.stringify(envelope(state))],'synthetic.json')]});
    await input.onchange();assert.equal(confirms(),1);assert.equal(w.localStorage.getItem('travelfx.v1'),null);
  }finally{dom.window.close();}
});
test('manual current automatic-file restore keeps local success visible when external folder metadata is unreadable',async()=>{
  const {w,dom}=await app();
  try{
    w.localStorage.setItem('auto-backup-files-v2:travelfx','{unfinished');
    const input=w.document.querySelector('dialog input[type="file"]');
    Object.defineProperty(input,'files',{configurable:true,value:[new w.File([JSON.stringify(envelope(state))],'synthetic.json')]});
    await input.onchange();
    assert.deepEqual(JSON.parse(w.localStorage.getItem('travelfx.v1')),state);
    assert.match(w.document.querySelector('dialog').textContent,/Backup restored\./);
    assert.match(w.document.querySelector('dialog').textContent,/Auto Backup needs attention/);
    assert.equal(w.localStorage.getItem('auto-backup-files-v2:travelfx'),'{unfinished');
  }finally{dom.window.close();}
});
for(const helper of ['auto-backup-files.js','auto-backup.js']){
 test(helper+' keeps manual restore usable from initially unreadable external metadata',async()=>{
  const {w,dom,file}=await app(undefined,{helper,metadata:'{unfinished',folderSupported:true});
  try{
   assert.match(w.document.querySelector('dialog').textContent,/Auto Backup needs attention/);
   assert.equal(await file(envelope(state)),'Backup restored.');
   assert.deepEqual(JSON.parse(w.localStorage.getItem('travelfx.v1')),state);
   assert.equal(w.localStorage.getItem('auto-backup-files-v2:travelfx'),'{unfinished');
  }finally{dom.window.close();}
 });
 test(helper+' migrates only valid legacy folder connection metadata and keeps recovery slots unchanged',async()=>{
  const oldConfig={enabled:true,folder:{name:'Synthetic folder',token:'synthetic-token-123'},slots:[envelope(state)]};
  const {w,dom}=await app(undefined,{helper,oldConfig,folderSupported:true});
  try{
   assert.deepEqual(JSON.parse(w.localStorage.getItem('auto-backup-files-v2:travelfx')),{folder:{name:'Synthetic folder'},folderToken:'synthetic-token-123'});
   assert.deepEqual(JSON.parse(w.localStorage.getItem('auto-backup-v1:travelfx')),oldConfig);
   assert.match(w.document.querySelector('dialog').textContent,/Existing recovery copies/);
  }finally{await new Promise(resolve=>setTimeout(resolve,0));dom.window.close();}
 });
}

for(const helper of ['auto-backup-files.js','auto-backup.js']){
 test(helper+' keeps committed view warning separate from unreadable folder metadata',async()=>{
  const {w,dom,file}=await app(undefined,{helper,metadata:'{unfinished',folderSupported:true});
  try{
   w.render=()=>{throw Error('Synthetic postcommit view failure');};
   const message=await file(envelope(state));
   assert.match(message,/^Backup restored\..*view could not refresh.*Reload/);
   assert.deepEqual(JSON.parse(w.localStorage.getItem('travelfx.v1')),state);
   assert.match(w.document.querySelector('dialog').textContent,/Auto Backup needs attention/);
   assert.equal(w.localStorage.getItem('auto-backup-files-v2:travelfx'),'{unfinished');
  }finally{dom.window.close();}
 });
}
