import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {chromium,type Browser} from 'playwright-core';
import {readFileSync} from 'node:fs';

let browser:Browser;
beforeAll(async()=>{browser=await chromium.launch({channel:'chrome',headless:true});});
afterAll(async()=>{await browser?.close();});
async function fixture({blocked=false,duplicate=false,changeUrl=true}={}) {
  // All requests are intercepted in an isolated context: no live site, accounts or user data.
  const context=await browser.newContext();
  await context.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="fa"><body>
  <nav aria-label="منو اصلی"><button id="city-open">کل ایران</button></nav><aside><button id="district-open">محله انتخاب</button></aside><h1>جستجو</h1><div id="dialogs"></div>
  <script>
  window.LeadRadarReader={blocked:()=>${blocked}};window.clearClicks=0;
  document.getElementById('city-open').onclick=()=>{document.getElementById('dialogs').innerHTML='<div role="dialog"><p>انتخاب شهر</p><button id="clear">حذف همه</button><input placeholder="جستجو در شهرهای ایران"><label><input type="checkbox" id="city-option">اسکو</label><button id="apply">تأیید</button></div>';document.getElementById('clear').onclick=()=>window.clearClicks++;document.getElementById('apply').onclick=()=>{document.getElementById('dialogs').innerHTML='';history.replaceState({},'', '/s/osku?q=کیف');};};
  document.getElementById('district-open').onclick=()=>{document.getElementById('dialogs').innerHTML='<div role="dialog"><p>انتخاب محله</p><input placeholder="جستجو"><label><input type="checkbox" id="district-option">پونک</label>${duplicate?'<label><input type="checkbox">پونک</label>':''}<button id="apply">نمایش ۱۰۰ آگهی</button></div>';document.getElementById('apply').onclick=()=>{document.getElementById('dialogs').innerHTML='';${changeUrl?"history.replaceState({},'',location.pathname+'/punak?q=کیف');":''}};};
  </script></body></html>`}));
  const page=await context.newPage();await page.goto('https://divar.ir/s/iran?q=کیف');
  await page.addScriptTag({content:readFileSync('extension/location-controls.js','utf8')});
  const apply=(filters:Record<string,unknown>)=>page.evaluate(async value=>{
    try{return {result:await (globalThis as any).LeadRadarLocationControls.apply(value)};}catch(error){return {error:(error as Error).message};}
  },filters);
  return {page,apply,close:()=>context.close()};
}
describe('native, public Divar location controls',()=>{
  it('resolves a city through the visible chooser then applies a district without losing keywords',async()=>{
    const f=await fixture();try{
      const result=await f.apply({selectCity:true,cityName:'اسکو',district:'پونک'});
      expect(result.error).toBeUndefined();expect(decodeURIComponent(result.result.url)).toBe('https://divar.ir/s/osku/punak?q=کیف');
      expect(await f.page.evaluate(()=>(globalThis as any).clearClicks)).toBe(1);
    }finally{await f.close();}
  });
  it('does not treat an ambiguous neighborhood label as a selection',async()=>{
    const f=await fixture({duplicate:true});try{const result=await f.apply({district:'پونک'});expect(result.error).toContain('چند محدوده');expect(f.page.url()).toContain('/s/iran?');}finally{await f.close();}
  });
  it('stops on a challenge before clicking any location control',async()=>{
    const f=await fixture({blocked:true});try{const result=await f.apply({selectCity:true,cityName:'اسکو'});expect(result.error).toContain('کپچا');expect(await f.page.getByRole('dialog').count()).toBe(0);}finally{await f.close();}
  });
  it('requires a changed, verified URL rather than trusting a disappearing dialog',async()=>{
    const f=await fixture({changeUrl:false});try{const result=await f.apply({district:'پونک'});expect(result.error).toContain('آدرس سایت تأیید نشد');expect(f.page.url()).toContain('/s/iran?');}finally{await f.close();}
  },20000);
});
