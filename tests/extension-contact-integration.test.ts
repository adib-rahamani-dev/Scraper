import { mkdtempSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium, type Browser } from 'playwright-core';
import {worker} from './helpers/extension-worker.js';

process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), 'radar-contact-contract-')), 'test.db');
const { saveCapturedContact, listCapturedAds } = await import('../src/server/cloud-capture.js');
const { adsWorkbook } = await import('../src/server/excel-export.js');
const { default: ExcelJS } = await import('exceljs');
let browser: Browser;
beforeAll(async () => { mkdirSync('artifacts/preview',{recursive:true});browser = await chromium.launch({ channel: 'chrome', headless: true }); });
afterAll(async () => { await browser?.close(); });
it.each([['divar','paused'],['sheypoor','paused'],['divar','running'],['sheypoor','running']] as const)('registers a %s contact with a %s details queue through the real worker, reader, database and Excel',async(source,queueStatus)=>{
  const url=source==='divar'?'https://divar.ir/v/full-pipeline/11':'https://www.sheypoor.com/v/full-pipeline-11.html';
  const phone=source==='divar'?'09123456880':'09123456881';
  const page=await browser.newPage();const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<main><h1>فروشگاه آزمون مسیر کامل</h1><button id="official">'+(source==='divar'?'اطلاعات تماس':'تماس با فروشنده')+'</button><div id="phone-row"></div></main>'}));await page.goto(url);
  const w=worker({captureJob:{id:'test-run',source,status:queueStatus,stage:'idle',index:1,processed:1,total:2,urls:[url,url],tabId:5,api:'http://127.0.0.1:4300',message:'منتظر اقدام'},...(queueStatus==='running'?{['capture-next-'+source]:Date.now()+1500}:{})});w.chrome.tabs.get.mockResolvedValue({id:5,url});
  w.fetch.mockImplementation(async(_url:string,options:any)=>{
    if(new URL(_url).pathname==='/api/extension/contact'){const value=JSON.parse(options.body);const ad=saveCapturedContact(value.source,value);return {ok:true,json:async()=>({saved:true,id:ad.id})} as any;}
    return {ok:true,json:async()=>({ok:true})} as any;
  });
  // Chrome retains the search document's sender URL while the SPA displays this ad.
  await page.exposeFunction('workerRequest',(message:any)=>w.send(message,{id:'test',url:source==='divar'?'https://divar.ir/s/tehran':'https://www.sheypoor.com/s/iran',tab:{id:5},frameId:0}));
  await page.evaluate(value=>{
    const g=globalThis as any;const original=g.Element.prototype.attachShadow;g.Element.prototype.attachShadow=function(options:any){return original.call(this,{...options,mode:'open'});};
    g.chrome={runtime:{id:'test',getManifest:()=>({version:'3.1.0'}),onMessage:{addListener:()=>{}},sendMessage:(message:any)=>g.workerRequest(message)},storage:{local:{get:async()=>({})},onChanged:{addListener:()=>{}}}};
    g.siteClicks=0;g.document.querySelector('#official').onclick=()=>{g.siteClicks++;g.document.querySelector('#phone-row').innerHTML='<span>شماره موبایل</span><a href="tel:'+value+'">'+value+'</a>';};
  },phone);
  await page.evaluate(readFileSync('extension/page-reader.js','utf8'));await page.evaluate(readFileSync('extension/content.js','utf8'));
  await page.getByRole('button',{name:'ثبت تماس کسب‌وکار',exact:true}).click();await page.getByText(queueStatus==='running'?'شماره ذخیره شد؛ صف خودکار از همان نقطه ادامه می‌یابد.':'شمارهٔ همین آگهی ذخیره شد؛ در پنل و اکسل در دسترس است.',{exact:true}).waitFor();
  expect(w.local.captureJob).toMatchObject({status:queueStatus,index:1,processed:1});expect(w.local.captureJob.contactHold).toBeUndefined();
  expect(await page.evaluate(()=>(globalThis as any).siteClicks)).toBe(1);expect(errors).toEqual([]);
  const ad=listCapturedAds().find(ad=>ad.url===url)!;expect(ad.phone).toBe(phone);
  const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(await adsWorkbook([ad]) as any);expect((workbook.worksheets[0]!.getRow(2).values as unknown[]).includes(phone)).toBe(true);
  await page.screenshot({path:'artifacts/preview/selected-contact-'+source+'-3.1.0.png',fullPage:true});await page.close();
});

it.each(['divar', 'sheypoor'] as const)('saves a selected %s business contact through the actual content-script/backend contract', async source => {
  const url = source === 'divar' ? 'https://divar.ir/v/fixture-business/1' : 'https://www.sheypoor.com/v/fixture-business-2.html';
  const phone = source === 'divar' ? '09123456780' : '09123456781';
  const page = await browser.newPage();
  const sent: Array<{ action: string; payload?: any }> = [];
  await page.route('**/*', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<main><h1>فروشگاه نمونهٔ آزمون</h1><button id="contact">${source === 'divar' ? 'اطلاعات تماس' : 'تماس با فروشنده'}</button><div id="row"></div></main>` }));
  await page.goto(url);
  await page.exposeFunction('testBackend', async (message: any) => {
    sent.push(message);
    if (message.action === 'contact') {
      // Real validation and persistence, rather than a mock that always says "saved".
      const ad = saveCapturedContact(message.payload.source, message.payload);
      return { result: { saved: true, id: ad.id } };
    }
    return { result: {} };
  });
  await page.evaluate(value => {
    const g = globalThis as any;
    const doc = g.document;
    doc.querySelector('#contact')!.addEventListener('click', () => {
      g.clicks = (g.clicks || 0) + 1;
      doc.querySelector('#row')!.innerHTML = `<span>شماره موبایل</span><b>${value}</b>`;
    });
    const attach = g.Element.prototype.attachShadow;
    g.Element.prototype.attachShadow = function (options: unknown) { const root = attach.call(this, options); g.testRadarRoot = root; return root; };
    g.chrome = {
      runtime: { id: 'fixture', getManifest: () => ({ version: '2.9.1' }), onMessage: { addListener: (fn: unknown) => { g.testCommand = fn; } }, sendMessage: (message: unknown) => g.testBackend(message) },
      storage: { local: { get: async () => ({}) }, onChanged: { addListener: () => {} } },
    };
  }, phone);
  await page.evaluate(readFileSync('extension/page-reader.js', 'utf8'));
  await page.evaluate(readFileSync('extension/content.js', 'utf8'));
  expect(await page.evaluate(() => (globalThis as any).testRadarRoot.querySelectorAll('select,input[type=checkbox]').length)).toBe(0);
  const result = await page.evaluate(expectedUrl => new Promise<any>(resolve => {
    (globalThis as any).testCommand({ command: 'reveal-contact', basis: 'public-business', confirmed: true, expectedUrl }, { id: 'fixture' }, resolve);
  }), url);
  expect(result).toMatchObject({ saved: true, url, source });
  expect(await page.evaluate(() => (globalThis as any).clicks)).toBe(1);
  expect(sent.filter(message => message.action === 'contact')).toHaveLength(1);
  const saved = listCapturedAds().find(ad => ad.url === url)!;
  expect(saved).toMatchObject({ phone, contact_source: 'visible-after-selected-reveal', contact_basis: 'public-business' });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await adsWorkbook([saved]) as any);
  const row = workbook.worksheets[0]!.getRow(2);
  expect((row.values as unknown[]).includes(phone)).toBe(true);
  await page.close();
});

it('still rejects unknown contact origins and missing explicit selected-ad confirmation', () => {
  const input = { ad: { title: 'فروشگاه نمونه', url: 'https://divar.ir/v/fixture-business/1' }, phone: '09123456780', basis: 'public-business', confirmed: true, contactSource: 'visible-after-selected-reveal' };
  expect(() => saveCapturedContact('divar', { ...input, confirmed: false })).toThrow();
  expect(() => saveCapturedContact('divar', { ...input, contactSource: 'hidden-api' })).toThrow();
});
it('answers a blocked content command before waiting for a worker notification, avoiding a circular message wait',async()=>{
  const page=await browser.newPage();await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<main><h1>آزمون</h1><div class="g-recaptcha">چالش امنیتی</div></main>'}));await page.goto('https://divar.ir/v/blocked-test/33');
  await page.evaluate(()=>{const g=globalThis as any;g.chrome={runtime:{id:'test',getManifest:()=>({version:'3.1.0'}),onMessage:{addListener:(fn:any)=>{g.testCommand=fn;}},sendMessage:(message:any)=>message.action==='site-challenge'?new Promise(()=>{}):Promise.resolve({result:{}})},storage:{local:{get:async()=>({})},onChanged:{addListener:()=>{}}}};});
  await page.evaluate(readFileSync('extension/page-reader.js','utf8'));await page.evaluate(readFileSync('extension/content.js','utf8'));
  const result=await page.evaluate(()=>new Promise<any>(resolve=>(globalThis as any).testCommand({command:'contact-ready'},{id:'test'},resolve)));
  expect(result.error).toContain('کپچا');await page.close();
});
