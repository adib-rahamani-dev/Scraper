import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

// Completely intercepted fixture pages. No user bank, source site or browser session is accessed.
const web=resolve('dist/web'),output=resolve('artifacts/preview');mkdirSync(output,{recursive:true});
const ads=Array.from({length:62},(_,index)=>({id:index+1,source:index>=52?'sheypoor':'divar',title:`آگهی آزمایشی ${index+1}`,url:`https://divar.ir/v/fixture/${index+1}`,topic:'آزمایشی',city:'تهران',region:'',price:'',description:'دادهٔ آزمایشی ایزوله',phone:null,contact_basis:'',note:'یادداشت ذخیره‌شده',status:'new',saved_at:'2026-11-01T08:00:00Z'}));
const recentDays=Array.from({length:14},(_,index)=>({day:new Date(Date.UTC(2026,9,19+index)).toISOString().slice(0,10),count:index+1}));
const dashboard={stats:{totalLeads:65,todayLeads:14,activeProjects:2,runningJobs:0,uniquePhones:3,averageScore:70},recentLeads:[],recentRuns:[],sourceCounts:[{source:'divar',count:52},{source:'sheypoor',count:10},{source:'balad',count:3}],dailyCounts:recentDays.slice(-7),insights:{timeZone:'Asia/Tehran',publicLeads:3,capturedAds:62,withPhone:3,withoutPhone:62,repeatedPhones:0,weekCurrent:77,weekPrevious:28,recentDays,cities:[{city:'تهران',count:50},{city:'قزوین',count:15}],leadStatuses:[{status:'new',count:2},{status:'qualified',count:1}],publicRuns:[{status:'failed',count:1},{status:'completed',count:1}],captureRuns:[{status:'paused',count:1}]}};
const runs=[{id:1,projectId:1,projectName:'پویش تهران',status:'completed',pagesScanned:3,leadsFound:2,duplicatesSkipped:1,blockedPages:0,progress:100,message:'پایان اجرا',startedAt:'2026-11-01T08:00:00Z',finishedAt:'2026-11-01T08:02:00Z'},{id:2,projectId:2,projectName:'پویش قزوین',status:'failed',pagesScanned:0,leadsFound:0,duplicatesSkipped:0,blockedPages:0,progress:0,message:'دریافت صفحه ممکن نشد',startedAt:'2026-11-01T08:00:00Z',finishedAt:'2026-11-01T08:01:00Z'}];
let failSave=true,failDashboard=false,holdNextList=false,releaseList,signalHeld;
const held=new Promise(resolve=>{signalHeld=resolve;});
let holdDashboard=false,releaseDashboard,signalDashboard;
const dashboardHeld=new Promise(resolve=>{signalDashboard=resolve;});
const errors=[];
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const context=await browser.newContext({viewport:{width:1440,height:1100}});
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    const json=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
    if(path==='/api/dashboard'){
      const result=structuredClone(failDashboard?{error:'خطای آزمایشی'}:dashboard),status=failDashboard?503:200;
      if(holdDashboard){holdDashboard=false;signalDashboard();await new Promise(resolve=>{releaseDashboard=resolve;});}
      return json(result,status);
    }
    if(path==='/api/captured-ads'){
      const rows=structuredClone(ads.filter(ad=>(!url.searchParams.get('source')||ad.source===url.searchParams.get('source'))&&(!url.searchParams.get('status')||ad.status===url.searchParams.get('status'))));
      if(holdNextList){holdNextList=false;signalHeld();await new Promise(resolve=>{releaseList=resolve;});}
      return json(rows);
    }
    if(/^\/api\/captured-ads\/\d+$/.test(path)&&route.request().method()==='PATCH'){
      if(failSave)return json({error:'خطای آزمایشی ذخیره'},500);
      const ad=ads.find(item=>item.id===Number(path.split('/').at(-1)));Object.assign(ad,route.request().postDataJSON());return json(ad);
    }
    if(path==='/api/runs')return json(runs);
    if(path==='/api/runtime')return json({local:true,cloud:false,version:'3.6.0'});
    if(path==='/api/extension-token')return json({active:true,expiresAt:'2026-12-01T00:00:00Z'});
    if(path.endsWith('/history'))return json({archived:0,removable:2});
    if(path.startsWith('/api/'))return json([]);
    const file=resolve(web,'.'+(path==='/'?'/index.html':path));
    if(!file.startsWith(web)||!existsSync(file))return route.fulfill({status:404,body:''});
    return route.fulfill({contentType:{'.js':'application/javascript','.css':'text/css','.html':'text/html; charset=utf-8','.ttf':'font/ttf','.json':'application/json'}[extname(file)]||'application/octet-stream',body:readFileSync(file)});
  });
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.goto('https://quality-fixture.test/');
  await page.getByRole('heading',{name:'کیفیت بانک اطلاعات',exact:true}).waitFor();
  assert.equal(await page.getByRole('progressbar',{name:'درصد رکوردهای دارای شماره'}).getAttribute('value'),'5');
  await page.getByRole('button',{name:'۱۴ روز',exact:true}).click();assert.equal(await page.locator('.discovery-day').count(),14);
  assert.equal(await page.locator('.chart-summary>strong').innerText(),'۱۰۵');
  await page.getByRole('button',{name:'۷ روز اخیر',exact:true}).click();
  assert.equal(await page.locator('.followup-metrics>div').first().locator('strong').innerText(),'۲');
  await page.screenshot({path:resolve(output,'workspace-3.6-desktop.png'),fullPage:true});
  await page.locator('.sidebar').getByRole('button',{name:'بانک آگهی‌ها',exact:true}).click();
  await page.getByRole('heading',{name:'آگهی آزمایشی 1',exact:true}).waitFor();
  assert.equal(await page.locator('.cloud-ad').count(),30);
  const card=page.locator('.cloud-ad').first(),note=card.getByRole('textbox',{name:'یادداشت آگهی آزمایشی 1',exact:true});
  await note.fill('ویرایش جدید حفظ شود');await card.getByRole('button',{name:'ذخیرهٔ وضعیت',exact:true}).click();
  await card.getByRole('alert').getByText('خطای آزمایشی ذخیره',{exact:true}).waitFor();
  assert.equal(await note.inputValue(),'ویرایش جدید حفظ شود');
  assert.equal(await card.getByText('تغییرات ذخیره‌نشده',{exact:true}).count(),1);
  failSave=false;holdNextList=true;
  await page.locator('.cloud-view').getByRole('button',{name:'تازه‌سازی',exact:true}).click();await held;
  await card.getByRole('button',{name:'ذخیرهٔ وضعیت',exact:true}).click();await card.getByRole('button',{name:'ذخیره شد',exact:true}).waitFor();
  releaseList();await page.waitForTimeout(100);
  assert.equal(await note.inputValue(),'ویرایش جدید حفظ شود','An older refresh cannot overwrite the saved draft');
  assert.equal(await card.getByText('تغییرات ذخیره‌نشده',{exact:true}).count(),0);
  await page.getByRole('navigation',{name:'صفحه‌بندی آگهی‌ها'}).getByRole('button',{name:'صفحهٔ بعد',exact:true}).click();
  await page.getByRole('heading',{name:'آگهی آزمایشی 31',exact:true}).waitFor();
  await page.getByRole('combobox',{name:'منبع',exact:true}).selectOption('sheypoor');
  await page.getByRole('heading',{name:'آگهی آزمایشی 53',exact:true}).waitFor();
  assert.equal(await page.locator('.cloud-ad').count(),10);assert.equal(await page.getByRole('navigation',{name:'صفحه‌بندی آگهی‌ها'}).count(),0);
  assert.ok((await page.locator('.cloud-view a').filter({hasText:'اکسل XLSX'}).getAttribute('href')).includes('source=sheypoor'));
  await page.locator('.sidebar').getByRole('button',{name:'تاریخچه اجرا',exact:true}).click();
  await page.getByRole('combobox',{name:'فیلتر وضعیت اجرا',exact:true}).selectOption('failed');assert.equal(await page.locator('.run-history-row').count(),1);
  await page.getByRole('textbox',{name:'جست‌وجوی تاریخچه اجرا',exact:true}).fill('٢');assert.equal(await page.locator('.run-history-row').count(),1);
  await page.getByRole('textbox',{name:'جست‌وجوی تاریخچه اجرا',exact:true}).fill('هیچ نتیجه‌ای');await page.getByRole('heading',{name:'اجرایی با این فیلتر پیدا نشد',exact:true}).waitFor();
  failDashboard=true;await page.getByRole('button',{name:'به‌روزرسانی داده‌ها',exact:true}).click();await page.locator('.stale-data-warning').waitFor();
  failDashboard=false;await page.locator('.stale-data-warning').getByRole('button',{name:'تلاش دوباره',exact:true}).click();await page.locator('.stale-data-warning').waitFor({state:'detached'});
  await page.locator('.sidebar').getByRole('button',{name:'نمای کلی',exact:true}).click();
  await page.locator('.overview-kpi>strong').first().getByText('۶۵',{exact:true}).waitFor();
  holdDashboard=true;
  await page.getByRole('button',{name:'به‌روزرسانی داده‌ها',exact:true}).click();await dashboardHeld;
  dashboard.stats.totalLeads=66;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.locator('.overview-kpi>strong').first().getByText('۶۶',{exact:true}).waitFor();
  releaseDashboard();await page.waitForTimeout(100);
  assert.equal(await page.locator('.overview-kpi>strong').first().innerText(),'۶۶','Older dashboard request cannot replace newer counts');
  await page.clock.install();dashboard.stats.totalLeads=67;await page.clock.fastForward(15100);
  await page.locator('.overview-kpi>strong').first().getByText('۶۷',{exact:true}).waitFor();
  await page.clock.resume();
  for(const width of [390,768,1024]){
    await page.setViewportSize({width,height:844});await page.waitForTimeout(300);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.equal(await page.evaluate(()=>['.overview','.insights-grid','.queue-insights'].every(selector=>{const rect=document.querySelector(selector).getBoundingClientRect();return rect.x>=0&&rect.right<=innerWidth;})),true);
    if(width===390)await page.screenshot({path:resolve(output,'workspace-3.6-mobile.png'),fullPage:true});
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: dashboard insights/14-day chart; draft retention and stale refresh race; saved confirmation; pagination/filter/export; run search/status; stale-data recovery; dashboard request ordering; automatic idle refresh; mobile RTL. Isolated fixtures only.');
}finally{releaseList?.();releaseDashboard?.();await browser.close();}
