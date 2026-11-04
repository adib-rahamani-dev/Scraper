import {readFileSync,mkdirSync,existsSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

// Render the built application against deterministic, fully intercepted fixtures.
// This does not inspect the user's browser, localhost panel, data, or login session.
const root=resolve(import.meta.dirname,'..'),web=resolve(root,'dist/web');
if(!existsSync(resolve(web,'index.html')))throw Error('Run npm run build first.');
const output=resolve(root,'artifacts/preview');mkdirSync(output,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
const errors=[];
let populated=false,failDashboard=false;
let setupTokensIssued=0;
const fixtureLead={id:1,projectId:1,source:'iran-tejarat',title:'فروشگاه آزمایشی',phone:'02112345678',phoneMasked:'021****5678',city:'تهران',category:'فروشگاه',url:'https://fixture.test/business',score:88,status:'qualified',isBusiness:true,discoveredAt:'2026-10-30T08:00:00Z'};
const fixtureDashboard={stats:{totalLeads:1842,todayLeads:48,activeProjects:4,runningJobs:0,uniquePhones:1256,averageScore:88},recentLeads:[fixtureLead],recentRuns:[],sourceCounts:[{source:'divar',count:920},{source:'sheypoor',count:552},{source:'iran-tejarat',count:370}],dailyCounts:[32,48,26,64,40,72,48].map((count,index)=>({day:`2026-10-${24+index}`,count}))};
try{
  const context=await browser.newContext({viewport:{width:1440,height:1100}});
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    if(path.startsWith('/api/')){
      if(path==='/api/dashboard'&&failDashboard)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'خطای آزمایشی سرویس'})});
      let body=[];
      if(path==='/api/dashboard')body={stats:{totalLeads:0,todayLeads:0,activeProjects:0,runningJobs:0,uniquePhones:0,averageScore:0},recentLeads:[],recentRuns:[],sourceCounts:[],dailyCounts:[]};
      if(path==='/api/dashboard'&&populated)body=fixtureDashboard;
      if(path==='/api/leads'&&populated)body=[fixtureLead];
      if(path==='/api/runtime')body={local:true,cloud:false,version:'3.2.0'};
      if(path==='/api/companion/state')body={count:0};
      if(path==='/api/extension-token')body={active:true,createdAt:'2026-10-20T10:00:00Z',expiresAt:'2026-11-20T10:00:00Z'};
      if(path==='/api/extension-token'&&route.request().method()==='POST'){setupTokensIssued++;body={token:'fixture-only-setup-token'};}
      if(path.endsWith('/history'))body={archived:0,removable:0};
      return route.fulfill({contentType:'application/json',body:JSON.stringify(body)});
    }
    if(path==='/lead-radar-extension.json')return route.fulfill({contentType:'application/json',body:JSON.stringify({version:'3.2.0'})});
    const file=resolve(web,'.'+(path==='/'?'/index.html':path));
    if(!file.startsWith(web)||!existsSync(file))return route.fulfill({status:404,body:''});
    const type={'.js':'application/javascript','.css':'text/css','.html':'text/html; charset=utf-8','.woff2':'font/woff2','.ttf':'font/ttf'}[extname(file)]||'application/octet-stream';
    return route.fulfill({contentType:type,body:readFileSync(file)});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{window.fixtureUpdates=[];window.addEventListener('message',event=>{if(event.source!==window||event.data?.type!=='lead-radar-command'||!event.data.action.startsWith('update-'))return;window.fixtureUpdates.push(event.data);const result=event.data.action==='update-check'?{available:true,version:'3.3.1'}:event.data.action==='update-apply'?{applying:true}:{};window.postMessage({type:'lead-radar-response',id:event.data.id,result},location.origin);});});
  await page.goto('https://radar-studio-fixture.test/');
  await page.evaluate(()=>document.fonts.ready);
  await page.getByRole('region',{name:'نمای کلی عملکرد'}).waitFor();
  await page.screenshot({path:resolve(output,'overview-empty-desktop.png'),fullPage:true});
  await page.locator('.sidebar').getByRole('button',{name:'جست‌وجو',exact:true}).click();
  await page.getByRole('heading',{name:'چی پیدا کنیم؟'}).waitFor();
  assert.equal(await page.getByRole('combobox',{name:'استان برای یافتن شهر',exact:true}).locator('option').count(),32);
  assert.equal(await page.getByRole('combobox',{name:'شهر',exact:true}).locator('option').count(),1120);
  await page.getByRole('combobox',{name:'استان برای یافتن شهر',exact:true}).selectOption({label:'تهران'});
  await page.getByRole('textbox',{name:'جست‌وجوی نام شهر',exact:true}).fill('تهران');
  await page.getByRole('combobox',{name:'شهر',exact:true}).selectOption({label:'تهران'});
  await page.getByRole('textbox',{name:'محلهٔ دیوار',exact:true}).fill('پونک');
  await page.screenshot({path:resolve(output,'geography-3.4.0-desktop.png'),fullPage:true});
  await page.locator('.search-studio').screenshot({path:resolve(output,'geography-3.4.0-panel.png')});
  await page.getByRole('combobox',{name:'استان برای یافتن شهر',exact:true}).selectOption({label:'قزوین'});
  assert.equal(await page.getByRole('combobox',{name:'شهر',exact:true}).inputValue(),'iran');
  assert.equal(await page.getByRole('textbox',{name:'محلهٔ دیوار',exact:true}).inputValue(),'');
  assert.equal(await page.getByRole('textbox',{name:'محلهٔ دیوار',exact:true}).isDisabled(),true);
  await page.locator('.sidebar').getByRole('button',{name:'تنظیمات',exact:true}).click();
  await page.getByRole('button',{name:'آپدیت اپ و افزونه',exact:true}).click();
  await page.getByText('بسته تأیید شد؛ اپ راه‌اندازی مجدد و افزونه خودکار بارگذاری می‌شود. این برگه را باز نگه دار.',{exact:true}).waitFor();
  const updateCalls=await page.evaluate(()=>window.fixtureUpdates);assert.equal(updateCalls.filter(call=>call.action==='update-apply').length,1);assert.deepEqual(updateCalls.find(call=>call.action==='update-apply').payload,{version:'3.3.1',confirmed:true});
  await page.locator('.sidebar').getByRole('button',{name:'جست‌وجو',exact:true}).click();
  await page.getByRole('note').getByText('آگهی‌ها خودکار؛ تماس انتخابی',{exact:true}).waitFor();
  await page.locator('.source-picker>button').filter({hasText:'گوگل مپ'}).click({timeout:5000});
  await page.getByRole('button',{name:'ثبت مکان باز در Chrome',exact:true}).waitFor();
  assert.equal(await page.locator('.business-capture').isVisible(),false);
  assert.ok((await page.locator('.studio-tools').boundingBox()).height<130,'Desktop tools must stay compact');
  await page.screenshot({path:resolve(output,'studio-maps-3.2.0-desktop.png'),fullPage:true});
  await page.getByRole('navigation',{name:'ابزارهای رادار'}).getByRole('button',{name:'تنظیمات',exact:true}).click();
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.getByRole('button',{name:'دیوار',exact:false}).click();
  await page.screenshot({path:resolve(output,'studio-search-3.2.0-desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.waitForTimeout(350);
  assert.ok((await page.locator('.sidebar').boundingBox()).x>=390,'Mobile sidebar must be off-canvas until opened');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:resolve(output,'studio-search-3.2.0-mobile.png'),fullPage:true});
  await page.setViewportSize({width:1440,height:1100});
  for(const label of ['نقشه‌ها','پویش‌های منابع عمومی','بانک سرنخ‌ها','بانک آگهی‌ها','تاریخچه اجرا','خروجی و گزارش','تنظیمات']){
    await page.locator('.sidebar').getByRole('button',{name:label,exact:true}).click();
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`No overflow in ${label}`);
    assert.ok(await page.locator('.workspace').innerText(),`Rendered ${label}`);
  }
  populated=true;
  await page.reload();await page.getByRole('region',{name:'نمای کلی عملکرد'}).waitFor();await page.evaluate(()=>document.fonts.ready);
  await page.getByText('۱٬۸۴۲',{exact:true}).first().waitFor();
  assert.equal(await page.locator('.overview-kpi').count(),4);
  assert.equal(await page.locator('.discovery-day').count(),7);
  assert.equal(await page.locator('.chart-summary>strong').innerText(),'۳۳۰');
  await page.getByRole('button',{name:'امروز',exact:true}).click();
  assert.equal(await page.locator('.discovery-day').count(),1);
  assert.equal(await page.locator('.chart-summary>strong').innerText(),'۴۸');
  await page.getByRole('button',{name:'۷ روز اخیر',exact:true}).click();
  await page.screenshot({path:resolve(output,'overview-desktop.png'),fullPage:true});
  for(const width of [390,768,1024]){
    await page.setViewportSize({width,height:width===390?844:1100});
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`Overview fits ${width}px`);
    if(width===390){
      assert.equal(await page.evaluate(()=>['.workspace','.overview','.overview-kpis','.overview-heading','.overview-charts'].every(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return r.x>=0&&r.right<=innerWidth;})),true,'RTL containers stay within both viewport edges');
      assert.ok((await page.locator('.sidebar').boundingBox()).x>=390,'Mobile navigation stays closed after resize');
      await page.screenshot({path:resolve(output,'overview-mobile.png'),fullPage:true});
      await page.getByRole('button',{name:'بازکردن منو',exact:true}).click();
      await page.locator('.sidebar.open').waitFor();
      await page.waitForTimeout(300);
      assert.ok((await page.locator('.sidebar').boundingBox()).x<390);
      await page.getByRole('button',{name:'بستن منو',exact:true}).click({position:{x:50,y:200}});
      await page.waitForTimeout(300);
    }
  }
  await page.setViewportSize({width:1440,height:1100});
  await page.getByRole('textbox',{name:'جستجو در بانک سرنخ‌های عمومی',exact:true}).fill('فروشگاه آزمایشی');
  await page.getByRole('textbox',{name:'جستجو در بانک سرنخ‌های عمومی',exact:true}).press('Enter');
  await page.getByText('فروشگاه آزمایشی',{exact:true}).first().waitFor();
  failDashboard=true;await page.reload();
  await page.getByRole('heading',{name:'ارتباط با سرویس محلی برقرار نشد',exact:true}).waitFor();
  failDashboard=false;await page.getByRole('button',{name:'تلاش دوباره',exact:true}).click();
  await page.getByRole('region',{name:'نمای کلی عملکرد'}).waitFor();
  for(const alreadyConnected of [false,true]){
    const setup=await context.newPage();setup.on('pageerror',e=>errors.push(e.message));
    await setup.addInitScript(initial=>{let connected=initial;window.setupCommands=[];window.addEventListener('message',event=>{if(event.source!==window||event.data?.type!=='lead-radar-command'||!['status','configure'].includes(event.data.action))return;window.setupCommands.push(event.data);if(event.data.action==='configure')connected=true;window.postMessage({type:'lead-radar-response',id:event.data.id,result:event.data.action==='status'?{connected,endpoint:'http://127.0.0.1:4300'}:{}},location.origin);});},alreadyConnected);
    const before=setupTokensIssued;
    await setup.goto('http://127.0.0.1:4300/?setup=connect');
    await setup.getByText('راه‌اندازی کامل شد',{exact:true}).waitFor();
    assert.equal(setupTokensIssued-before,alreadyConnected?0:1,'Existing connection is preserved; new connection issues one token');
    assert.equal(new URL(setup.url()).searchParams.has('setup'),false,'One-time setup URL is cleared');
    const commands=await setup.evaluate(()=>window.setupCommands);
    assert.equal(commands.filter(command=>command.action==='configure').length,alreadyConnected?0:1);
    await setup.close();
  }
  const missing=await context.newPage();const beforeMissing=setupTokensIssued;
  await missing.goto('http://127.0.0.1:4300/?setup=connect');
  await missing.getByRole('button',{name:'تازه‌سازی و اتصال',exact:true}).waitFor();
  assert.equal(setupTokensIssued,beforeMissing,'Missing extension never rotates a working token');
  await missing.close();
  assert.deepEqual(errors,[]);
  console.log('PASS: all 9 sections; dashboard values/period; bank search; service recovery; updates; geography; maps; Escape; mobile menu; 390/768/1024/1440px; installer auto-pairing, preserved existing pairing and missing-extension recovery. No page errors. Isolated fixtures only.');
}finally{await browser.close();}
