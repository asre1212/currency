const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const XLSX=require('xlsx');
async function workbook(amount){
 let bytes,name;
 const dom=new JSDOM(fs.readFileSync(require.resolve('../index.html'),'utf8'),{url:'https://example.test/currency/',runScripts:'dangerously',beforeParse(w){
  w.scrollTo=()=>{};w.fetch=async()=>({ok:true,json:async()=>({result:'success',base_code:'USD',time_last_update_unix:1780000000,rates:{USD:1,EUR:.9,GBP:.8,JPY:145,MXN:18}})});
  w.XLSX={utils:XLSX.utils,writeFile:(value,file)=>{name=file;bytes=XLSX.write(value,{type:'buffer',bookType:'xlsx'});}};
 }});
 const w=dom.window;await new Promise(resolve=>w.addEventListener('load',resolve));await w.fetchRates();
 const input=w.document.querySelector('#pinAmount');input.value=amount;input.dispatchEvent(new w.Event('input'));
 w.document.querySelector('#exportXlsxBtn').click();
 return {dom,w,name,book:XLSX.read(bytes,{type:'buffer'})};
}
test('zero quick-conversion amount remains zero in a real XLSX round trip',async()=>{
 const {dom,w,book,name}=await workbook('0');try{
  assert.match(name,/^travelfx-.*\.xlsx$/);assert.deepEqual(book.SheetNames,['Pinned','All Rates','Settings']);
  const rows=XLSX.utils.sheet_to_json(book.Sheets.Pinned,{header:1});
  assert.equal(rows.find(row=>String(row[0]).startsWith('USD basis:'))[0],'USD basis: $0');
  assert.equal(rows.find(row=>row[0]==='EUR')[3],0);assert.match(w.document.querySelector('#pinAmtLbl').textContent,/\$0\.00/);
 }finally{dom.window.close();}
});
test('decimal amounts, rates, inverse values and settings survive XLSX encoding and reading',async()=>{
 const {dom,book}=await workbook('12.5');try{
  const rows=name=>XLSX.utils.sheet_to_json(book.Sheets[name],{header:1});
  assert.equal(rows('Pinned').find(row=>row[0]==='EUR')[3],11.25);
  assert.equal(rows('Pinned').find(row=>row[0]==='JPY')[3],1812.5);
  const eur=rows('All Rates').find(row=>row[0]==='EUR');assert.equal(eur[2],.9);assert.equal(eur[3],1.111111);
  assert.equal(rows('Settings').find(row=>row[0]==='Selected currency')[1],'EUR');
  assert.equal(rows('Settings').find(row=>row[0]==='U.S. sales tax %')[1],7.5);
 }finally{dom.window.close();}
});
