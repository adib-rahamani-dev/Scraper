import {readFileSync} from 'node:fs';
import {chromium,type Browser,type Page} from 'playwright-core';
import {beforeAll,afterAll,expect,it} from 'vitest';

let browser:Browser;
beforeAll(async()=>{browser=await chromium.launch({channel:'chrome',headless:true});});
afterAll(async()=>{await browser?.close();});
const urls={
  'google-maps':'https://www.google.com/maps/place/Fixture-business',
  neshan:'https://neshan.org/maps/places/fixture-business',
  balad:'https://balad.ir/p/fixture-business',
};
async function fixture(url:string,html='<main><h1>کسب‌وکار آزمایشی</h1><a href="tel:02112345678">تلفن عمومی</a></main>'){
  const page=await browser.newPage();const messages:any[]=[];
  // Isolated synthetic pages only: every network request is intercepted.
  await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8">'+html}));
  await page.goto(url);await page.clock.install();
  await page.exposeFunction('fixtureSend',async(message:any)=>{messages.push(message);return {result:{saved:true,duplicate:false}};});
  await page.evaluate(()=>{
    const g=globalThis as any;
    g.chrome={runtime:{id:'fixture',getManifest:()=>({version:'3.2.0'}),sendMessage:(message:unknown)=>g.fixtureSend(message),onMessage:{addListener:()=>{}}}};
    // Test-only access to the actual overlay controls; production shadow stays closed.
    const attach=g.Element.prototype.attachShadow;
    g.Element.prototype.attachShadow=function(init:any){return attach.call(this,{...init,mode:'open'});};
  });
  await page.evaluate(readFileSync('extension/business-reader.js','utf8'));
  await page.evaluate(readFileSync('extension/business-content.js','utf8'));
  return {page,messages};
}
const saves=(messages:any[])=>messages.filter(m=>m.action==='business-contact');
async function advance(page:Page,ms=3500){await page.clock.runFor(ms);await page.waitForTimeout(50);}

it.each(Object.keys(urls) as Array<keyof typeof urls>)('autosaves only the selected visible %s business after an explicit opt-in',async source=>{
  const {page,messages}=await fixture(urls[source]);
  await advance(page);expect(saves(messages)).toHaveLength(0);
  await page.locator('#auto').check();await advance(page);
  await expect.poll(()=>saves(messages).length).toBe(1);
  expect(saves(messages)[0]).toMatchObject({automatic:true,pageUrl:urls[source],payload:{source,url:urls[source],phone:'02112345678',title:'کسب‌وکار آزمایشی',contactSource:'visible-public-business',confirmed:true}});
  await advance(page,40000);expect(saves(messages)).toHaveLength(1);
  await page.locator('#auto').uncheck();await page.evaluate(()=>{const g=globalThis as any;g.history.pushState({},'',g.location.pathname+'-next');});
  await advance(page);expect(saves(messages)).toHaveLength(1);await page.close();
});
it('waits for a stable selected place, records the next user-selected SPA place once, and never clicks site controls',async()=>{
  const {page,messages}=await fixture(urls.balad);
  await page.evaluate(()=>{const g=globalThis as any;g.siteClicks=0;g.document.querySelector('main').addEventListener('click',()=>{g.siteClicks++;});});
  await page.locator('#auto').check();await advance(page);
  await expect.poll(()=>saves(messages).length).toBe(1);
  await page.evaluate(()=>{const g=globalThis as any;g.history.pushState({},'','/p/second-business');g.document.querySelector('h1').textContent='کسب‌وکار دوم';g.document.querySelector('a').setAttribute('href','tel:02187654321');});
  await advance(page,5000);expect(saves(messages)).toHaveLength(1);
  await advance(page,35000);await expect.poll(()=>saves(messages).length).toBe(2);
  expect(saves(messages)[1].payload).toMatchObject({url:'https://balad.ir/p/second-business',title:'کسب‌وکار دوم',phone:'02187654321'});
  expect(await page.evaluate(()=>(globalThis as any).siteClicks)).toBe(0);await page.close();
});
it('stops automatic saves and requests a manual CAPTCHA notification without clicking or submitting it',async()=>{
  const {page,messages}=await fixture(urls.neshan,'<main><h1>کسب‌وکار تست</h1><a href="tel:02112345678">تلفن</a><div class="g-recaptcha">CAPTCHA</div></main>');
  await page.locator('#auto').click();await advance(page);
  expect(saves(messages)).toHaveLength(0);expect(messages.filter(m=>m.action==='site-challenge')).toHaveLength(1);
  expect(await page.locator('#auto').isChecked()).toBe(false);
  expect(await page.locator('#status').textContent()).toContain('کپچا');
  await page.locator('.g-recaptcha').evaluate(node=>node.remove());await advance(page,10000);
  expect(saves(messages)).toHaveLength(0);await page.close();
});
it('does not autosave a search list, a missing phone, or ambiguous place details',async()=>{
  for(const [url,html] of [
    ['https://www.google.com/maps/search/?api=1&query=test','<h1>نتایج</h1><a href="tel:02112345678">تلفن</a>'],
    [urls.balad,'<h1>فروشگاه</h1><p>شماره در توضیحات 09123456789</p>'],
    [urls.neshan,'<h1>فروشگاه</h1><a href="tel:02112345678">تلفن</a><a href="tel:02187654321">تلفن</a>'],
  ]){
    const {page,messages}=await fixture(url!,html);await page.locator('#auto').check();await advance(page,6000);expect(saves(messages)).toHaveLength(0);await page.close();
  }
});
it('never reports success when the server does not explicitly acknowledge a save',async()=>{
  const {page}=await fixture(urls.balad);
  await page.evaluate(()=>{(globalThis as any).chrome.runtime.sendMessage=async()=>({result:{saved:false}});});
  await page.locator('#auto').check();await advance(page);
  expect(await page.locator('#auto').isChecked()).toBe(false);
  expect(await page.locator('#status').textContent()).toContain('تأیید نشد');await page.close();
});
