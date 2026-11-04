import {readFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {chromium,type Browser,type BrowserContext} from 'playwright-core';
import {beforeAll,afterAll,expect,it} from 'vitest';
let browser:Browser;
beforeAll(async()=>{browser=await chromium.launch({channel:'chrome',headless:true});});
afterAll(async()=>{await browser?.close();});
async function fixture():Promise<BrowserContext>{
  const context=await browser.newContext({viewport:{width:380,height:640},deviceScaleFactor:1});
  const manifest=JSON.parse(readFileSync('extension/manifest.json','utf8'));
  // Every URL, including local API/update URLs, is intercepted. No real panel or site is accessed.
  await context.route('**/*',route=>{
    const name=new URL(route.request().url()).pathname.slice(1);
    if(['popup.html','options.html','popup.css','popup.js','options.js','update-check.js'].includes(name))return route.fulfill({contentType:name.endsWith('.html')?'text/html; charset=utf-8':name.endsWith('.css')?'text/css':'application/javascript',body:readFileSync(resolve('extension',name),'utf8')});
    return route.fulfill({contentType:'application/json',body:JSON.stringify({version:manifest.version,build:'a'.repeat(64)})});
  });
  await context.addInitScript(version=>{
    (globalThis as any).chrome={runtime:{getManifest:()=>({version}),getURL:(name:string)=>'https://lead-radar-ui.test/'+name,sendMessage:async()=>({result:{}})},storage:{local:{get:async()=>({}),remove:async()=>{},set:async()=>{}},onChanged:{addListener:()=>{}}},permissions:{request:async()=>false}};
  },manifest.version);
  return context;
}
it('renders the compact dark popup with working disclosure, version and accessible controls',async()=>{
  const context=await fixture();const page=await context.newPage();const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('https://lead-radar-ui.test/popup.html');
  await page.getByText('به‌روز است.',{exact:false}).waitFor();
  expect(await page.locator('#installed-version').textContent()).toBe('v'+JSON.parse(readFileSync('extension/manifest.json','utf8')).version);
  expect(await page.locator('#connection').textContent()).toContain('اتصال تنظیم نشده');
  expect(await page.locator('#search').isVisible()).toBe(false);
  expect(await page.locator('#resume').isVisible()).toBe(false);
  expect(await page.locator('#options').getAttribute('aria-label')).toBe('تنظیم اتصال محلی');
  expect(await page.evaluate(()=>(globalThis as any).document.documentElement.scrollWidth<=(globalThis as any).innerWidth)).toBe(true);
  await page.getByText('جست‌وجوی سریع',{exact:true}).click();expect(await page.locator('#search').isVisible()).toBe(true);
  await page.getByText('جست‌وجوی سریع',{exact:true}).click();
  expect(errors).toEqual([]);mkdirSync('artifacts/preview',{recursive:true});await page.screenshot({path:'artifacts/preview/extension-3.0.1-popup.png',fullPage:true});await context.close();
});
it('renders local options and rejects an invalid connection key without clearing bank data',async()=>{
  const context=await fixture();const page=await context.newPage();const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('https://lead-radar-ui.test/options.html');await page.getByText('به‌روز است.',{exact:false}).waitFor();
  expect(await page.locator('#panel').getAttribute('href')).toBe('http://127.0.0.1:4300/');
  await page.locator('#save').click();expect(await page.locator('#message').textContent()).toContain('کلید اتصال');
  await page.locator('#remove').click();await page.getByText('داده‌های بانک حذف نشدند.',{exact:false}).waitFor();expect(errors).toEqual([]);
  await page.screenshot({path:'artifacts/preview/extension-3.0.1-options.png',fullPage:true});await context.close();
});
