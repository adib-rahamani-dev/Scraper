import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {beforeAll,afterAll,expect,it} from 'vitest';
import {chromium,type Browser,type Page} from 'playwright-core';
import ExcelJS from 'exceljs';
import {saveBusinessContact,businessContactExportAds} from '../src/server/business-intake.js';
import {canonicalBusinessUrl} from '../src/server/policy.js';
import {adsWorkbook} from '../src/server/excel-export.js';
import type {MapSourceId} from '../src/shared/types.js';
let browser:Browser;
beforeAll(async()=>{browser=await chromium.launch({channel:'chrome',headless:true});});
afterAll(async()=>{await browser?.close();});
const reader=readFileSync('extension/business-reader.js','utf8');
async function fixture(url:string,html:string):Promise<Page>{const page=await browser.newPage();await page.route('**/*',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8">'+html}));await page.goto(url);await page.evaluate(reader);return page;}
const urls:Record<MapSourceId,string>={'google-maps':'https://www.google.com/maps/place/Fixture-store',neshan:'https://neshan.org/maps/places/fixture-store',balad:'https://balad.ir/p/fixture-store'};
it.each(['google-maps','neshan','balad'] as const)('reads only the one selected visible %s business contact, with source and address',async source=>{
  const page=await fixture(urls[source],'<main><h1>فروشگاه نمونهٔ تست</h1><a href="tel:%2B982112345678">تماس</a><dl><dt>نشانی</dt><dd>تهران، خیابان نمونه</dd></dl><span data-business-category>لوازم تحریر</span><a aria-label="وب‌سایت" href="https://example.com/">سایت کسب‌وکار</a><p>شماره در توضیحات 09999999999</p><div hidden><a href="tel:09111111111">مخفی</a></div><div class="reviews"><a href="tel:09222222222">تلفن نظر کاربر</a></div></main>');
  const result=await page.evaluate(()=>(globalThis as any).LeadRadarBusinessReader.read());
  expect(result).toMatchObject({source,url:urls[source],title:'فروشگاه نمونهٔ تست',phone:'02112345678',address:'تهران، خیابان نمونه',category:'لوازم تحریر',website:'https://example.com/',contactSource:'visible-public-business',confirmed:true});expect(result.description).toBe('');await page.close();
});
it('reads a Google Maps public accessible phone control without accessing internal application state',async()=>{
  const page=await fixture(urls['google-maps'],'<div role="main"><h1>فروشگاه تست</h1><button data-item-id="phone:tel:IGNORE-HIDDEN-VALUE" aria-label="Phone: +98 21 1234 5678">تلفن</button><button data-item-id="address" aria-label="Address: تهران، خیابان نمونه">نشانی</button><button class="DkEaL">فروشگاه</button></div>');
  expect(await page.evaluate(()=>(globalThis as any).LeadRadarBusinessReader.read())).toMatchObject({phone:'02112345678',address:'تهران، خیابان نمونه',category:'فروشگاه'});await page.close();
});
it.each([
  ['general search','https://www.google.com/maps/search/?api=1&query=store','<h1>Search results</h1><a href="tel:02112345678">تماس</a>','کسب‌وکار'],
  ['missing phone',urls.balad,'<h1>فروشگاه</h1><p>شماره در توضیحات 09123456789</p>','شمارهٔ تماس عمومی'],
  ['masked phone',urls.neshan,'<h1>فروشگاه</h1><button aria-label="Phone: 0912XXX6789">تماس</button>','شمارهٔ تماس عمومی'],
  ['multiple businesses',urls.balad,'<h1>فروشگاه یک</h1><h1>فروشگاه دو</h1><a href="tel:02112345678">تماس</a>','کسب‌وکار مشخص'],
  ['multiple phones',urls.balad,'<h1>فروشگاه</h1><a href="tel:02112345678">تلفن</a><a href="tel:09123456789">همراه</a>','چند شماره'],
  ['visible CAPTCHA',urls.balad,'<h1>فروشگاه</h1><a href="tel:02112345678">تلفن</a><div class="g-recaptcha">verification</div>','کپچا'],
])('rejects %s instead of fabricating a business contact',async(_kind,url,html,error)=>{
  const page=await fixture(url!,html!);await expect(page.evaluate(()=>(globalThis as any).LeadRadarBusinessReader.read())).rejects.toThrow(error!);await page.close();
});
it.each([
  ['google-maps','https://maps.google.com/maps?cid=123456789&hl=fa&utm_source=test'],
  ['google-maps','https://google.com/maps/place/Example/?query_place_id=ChIJabc123&api=1&query=Example&hl=fa'],
  ['neshan','https://neshan.org/maps/places/test-place/test-name/?utm_source=test#contact'],
  ['balad','https://balad.ir/p/test-place/?utm_source=test#contact'],
] as const)('canonicalizes %s place identity exactly as the backend',async(source,url)=>{
  const page=await fixture(url,'<h1>فروشگاه تست</h1>');expect(await page.evaluate(()=>(globalThis as any).LeadRadarBusinessReader.canonical())).toBe(canonicalBusinessUrl(source,url));await page.close();
});
it('saves the actual maps content-script payload in the local business bank and a nonempty Excel phone cell',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE projects(id INTEGER PRIMARY KEY,campaign_id INTEGER,name TEXT,target_url TEXT,source TEXT,city TEXT,keywords TEXT,max_pages INTEGER,delay_ms INTEGER,status TEXT,created_at TEXT,updated_at TEXT);
    CREATE TABLE leads(id INTEGER PRIMARY KEY,project_id INTEGER,run_id INTEGER,source TEXT,title TEXT,phone TEXT,city TEXT DEFAULT '',category TEXT DEFAULT '',url TEXT,score INTEGER,status TEXT DEFAULT 'new',is_business INTEGER DEFAULT 0,discovered_at TEXT);`);
  const page=await fixture(urls.balad,'<main><h1>فروشگاه تست</h1><a href="tel:02112345678">تلفن عمومی</a><dl><dt>نشانی</dt><dd>تهران، خیابان نمونه</dd></dl></main>');
  const messages:any[]=[];
  await page.exposeFunction('testBackend',async(message:any)=>{messages.push(message);if(message.action==='business-contact'){const result=saveBusinessContact(db,message.payload);return {result:{saved:true,id:result.contact.id,duplicate:result.duplicate}};}return {result:{}};});
  await page.evaluate(()=>{const g=globalThis as any;g.chrome={runtime:{id:'fixture',getManifest:()=>({version:'3.0.0'}),sendMessage:(message:unknown)=>g.testBackend(message),onMessage:{addListener:(fn:Function)=>g.testCommand=fn}}};});
  await page.evaluate(readFileSync('extension/business-content.js','utf8'));
  const command={command:'capture-business',confirmed:true,expectedUrl:urls.balad};
  const send=async(value:unknown)=>page.evaluate(message=>new Promise<any>(resolve=>(globalThis as any).testCommand(message,{id:'fixture'},resolve)),value);
  expect((await send({...command,confirmed:false})).error).toContain('انتخاب');expect(messages).toHaveLength(0);
  expect(await send(command)).toMatchObject({saved:true,duplicate:false,url:urls.balad});
  expect(await send(command)).toMatchObject({saved:true,duplicate:true});
  const ads=businessContactExportAds(db);expect(ads).toHaveLength(1);expect(ads[0]?.phone).toBe('02112345678');expect(ads[0]?.attributes).toContain('تهران، خیابان نمونه');
  expect(ads[0]?.address).toBe('تهران، خیابان نمونه');expect(ads[0]?.provenance).toContain(urls.balad);
  const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(await adsWorkbook(ads) as any);expect((workbook.worksheets[0]!.getRow(2).values as unknown[]).includes('02112345678')).toBe(true);
  const sheet=workbook.worksheets[0]!;
  const headers=sheet.getRow(1).values as unknown[];
  expect(sheet.getCell(2,headers.indexOf('آدرس کسب‌وکار')).value).toBe('تهران، خیابان نمونه');
  expect(sheet.getCell(2,headers.indexOf('سوابق منابع')).value).toContain(urls.balad);
  await page.close();db.close();
});
