const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
async function app(){
  const dom=new JSDOM(fs.readFileSync(require.resolve('../index.html'),'utf8'),{url:'https://example.test/currency/',runScripts:'dangerously',beforeParse(w){w.scrollTo=()=>{};w.fetch=async()=>({ok:true,json:async()=>({result:'success',base_code:'USD',rates:{USD:1,EUR:.9,GBP:.8,JPY:145,MXN:18}})});}});
  const w=dom.window;await new Promise(resolve=>w.addEventListener('load',resolve));await w.fetchRates();
  const input=(id,value)=>{const el=w.document.getElementById(id);el.value=value;el.dispatchEvent(new w.Event('input'));};
  return {dom,w,input};
}
test('USD-to-foreign keeps direct conversion, VAT tag and US tax comparison distinct',async()=>{
 const {dom,w,input}=await app();try{
   input('defTaxRate','10');input('vatRate','20');input('amountInput','100');
   assert.equal(w.document.querySelector('#resultBig').textContent,'€90.00');
   const secondary=w.document.querySelector('#resultSecondary').textContent;
   assert.match(secondary,/U\.S\. sales tax/);assert.match(secondary,/€99\.00/);assert.match(secondary,/€108\.00/);
 }finally{dom.window.close();}
});
test('foreign-to-USD shows direct price and strips included VAT only in its separate comparison',async()=>{
 const {dom,w,input}=await app();try{
   input('defTaxRate','10');input('vatRate','20');input('amountInput','108');w.document.querySelector('#dirFXtoUSD').click();
   assert.equal(w.document.querySelector('#resultBig').textContent,'$120.00');
   const secondary=w.document.querySelector('#resultSecondary').textContent;
   assert.match(secondary,/−€18\.00/);assert.match(secondary,/\$100\.00 · €90\.00/);assert.match(secondary,/\$132\.00 · €118\.80/);
 }finally{dom.window.close();}
});
