(() => {
  if(window!==window.top||document.getElementById('lead-radar-extension'))return;
  const reader=globalThis.LeadRadarReader;
  const source=location.hostname.includes('divar.ir')?'divar':'sheypoor';
  const version=chrome.runtime.getManifest().version;
  const channelError=error=>/context invalidated|message channel closed|message port closed|Receiving end|Could not establish/i.test(error?.message||'')?'ارتباط افزونه قطع شده؛ افزونه را Reload کن و این برگه را تازه کن. هیچ ثبت تازه‌ای تأیید نشده است. [EXTENSION_RELOAD]':error?.message||'ارتباط با افزونه ممکن نشد.';
  const send=async(action,extra={})=>{
    try{const response=await chrome.runtime.sendMessage({...extra,action,pageUrl:location.href,clientVersion:version});if(!response||typeof response!=='object')throw new Error('افزونه پاسخ معتبر نداد؛ Reload و تازه‌سازی برگه لازم است.');if(response.error)throw new Error(response.error);return response.result;}
    catch(error){throw new Error(channelError(error));}
  };
  let loginAttempt=null,operationBusy=false,lastNotice='',lastBlocked=false;
  let effectiveLimits={intervalMs:30000,hourlyLimit:20,maxAds:20};
  async function syncLimits(){
    try{
      const stored=await chrome.storage?.local?.get('rateLimitConfig');
      const cfg=stored?.rateLimitConfig;
      if(cfg&&typeof cfg==='object'){
        const per=cfg.perSourceLimits?.[source];
        effectiveLimits={
          intervalMs:Math.max(1000,Math.min(60000,Number(per?.intervalMs??cfg.browserIntervalMs)||30000)),
          hourlyLimit:Math.max(5,Math.min(500,Number(per?.hourlyLimit??cfg.hourlyBrowserLimit)||20)),
          maxAds:Math.max(1,Math.min(100,Number(per?.maxAds??cfg.maxBrowserAds)||20)),
        };
        const limitInput=find('#limit');
        if(limitInput){
          limitInput.max=String(effectiveLimits.maxAds);
          if(Number(limitInput.value)===20||Number(limitInput.value)>effectiveLimits.maxAds){
            limitInput.value=String(effectiveLimits.maxAds);
          }
        }
        const quotaEl=find('.quota');
        if(quotaEl)quotaEl.textContent=`سقف ${effectiveLimits.hourlyLimit} درخواست/ساعت · فاصله ${Math.round(effectiveLimits.intervalMs/1000)} ثانیه · کپچا دستی`;
        for(const btn of root.querySelectorAll('.speed-bar button')){
          btn.classList.toggle('active',Number(btn.dataset.interval)*1000===effectiveLimits.intervalMs&&Number(btn.dataset.hourly)===effectiveLimits.hourlyLimit);
        }
      }
    }catch{}
  }
  async function alertBlock(){try{if(reader.blocked())await send('site-challenge');}catch{}}
  chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(sender.id!==chrome.runtime.id||!['login','login-status','contact-ready','reveal-contact','search','detail'].includes(message?.command))return;
    const execute=async()=>{
      if(message.command==='login'){loginAttempt ||= globalThis.LeadRadarLogin.login(message.phone).finally(()=>{loginAttempt=null;});return await loginAttempt;}
      if(message.command==='login-status')return {...await globalThis.LeadRadarLogin.status({inspect:message.inspect===true,waitReady:message.waitReady===true}),source,version};
      if(message.command==='contact-ready')return {ready:Boolean(reader.detail()),url:location.href};
      if(message.command==='reveal-contact')return await revealAndSave(message);
      if(message.command==='search'){
        if(message.filters&&(message.filters.selectCity||message.filters.district))await globalThis.LeadRadarLocationControls.apply(message.filters);
        await reader.ready('search',20000);const search=reader.search(message.limit||100);
        if(message.filters){search.context.city=message.filters.cityLabel;search.context.region=message.filters.district||'';search.items=search.items.map(item=>({...item,city:search.context.city,region:search.context.region,searchUrl:search.context.searchUrl}));}
        return {search};
      }
      await reader.ready('detail');return {ad:reader.detail(message.context||{})};
    };
    execute().then(respond).catch(error=>{respond({error:channelError(error)});void alertBlock();});return true;
  });
  async function revealAndSave({basis,confirmed,expectedUrl,requestId=crypto.randomUUID()}){
    if(confirmed!==true||!['direct-consent','public-business'].includes(basis))throw new Error('مبنای واقعی ثبت تماس همین آگهی را انتخاب کن.');
    try{
      status('۱ از ۳ · بررسی اتصال و همین آگهی…');
      const ad=reader.detail();if(!ad)throw new Error('آگهی هنوز بارگذاری نشده است.');if(ad.url!==expectedUrl)throw new Error('آگهی تغییر کرده است؛ برگه را تازه کن.');
      let permit=await send('contact-permit',{payload:{source,url:ad.url,basis,confirmed:true,requestId}});
      if(permit?.allowed===false){
        const wait=Math.max(0,Number(permit.retryAt)-Date.now());
        const serverInterval=Number(permit.intervalMs)||effectiveLimits.intervalMs;
        if(!Number.isFinite(wait)||wait>Math.max(31000,serverInterval+5000))throw new Error('زمان انتظار نامعتبر است؛ ثبت تماس انجام نشد.');
        status(`انتظار ${Math.ceil(wait/1000)} ثانیه برای ریت‌لیمیت؛ صف موقتاً نگه داشته شده…`);
        await new Promise(resolve=>setTimeout(resolve,wait+50));
        if(reader.detail()?.url!==ad.url)throw new Error('آگهی در زمان انتظار عوض شد؛ ثبت انجام نشد.');
        permit=await send('contact-permit',{payload:{source,url:ad.url,basis,confirmed:true,requestId}});
        if(permit?.allowed===false)throw new Error('هنوز نوبت ثبت تماس نرسیده؛ صف برای بررسی محفوظ ماند.');
      }
      status('۲ از ۳ · نمایش تماس در سایت…');
      await reader.revealContact({basis,confirmed:true,expectedUrl:ad.url});
      const phones=reader.contactPhones();if(phones.length!==1)throw new Error(phones.length?'چند شماره نمایان است؛ چیزی ثبت نشد.':'شماره هنوز نمایان نیست؛ ورود یا پیام سایت را بررسی کن.');
      status('۳ از ۳ · ذخیره در بانک محلی…');
      const result=await send('contact',{requestId,payload:{source,ad,phone:phones[0],basis,confirmed:true,contactSource:'visible-after-selected-reveal'}});
      if(result?.saved!==true)throw new Error('پنل ذخیرهٔ شماره را تأیید نکرد؛ شماره ثبت‌شده محسوب نمی‌شود. [SAVE_UNCONFIRMED]');
      let finished;
      try{finished=await send('contact-finish',{url:ad.url,requestId,success:true});}
      catch{status('شماره ذخیره شد؛ ادامهٔ صف تأیید نشد. وضعیت صف را بررسی کن.');return {saved:true,source,url:ad.url,queueResumed:false};}
      await send('contact-alert',{clear:true}).catch(()=>{});status(finished?.resumed?'شماره ذخیره شد؛ صف خودکار از همان نقطه ادامه می‌یابد.':'شمارهٔ همین آگهی ذخیره شد؛ در پنل و اکسل در دسترس است.');return {saved:true,source,url:ad.url};
    }catch(error){await send('contact-finish',{url:expectedUrl,requestId,success:false,message:error.message}).catch(()=>{});void alertBlock();throw error;}
  }
  const icon=(path)=>`<svg aria-hidden="true" viewBox="0 0 24 24">${path}</svg>`;
  const icons={radar:icon('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="m12 12 7-7"/>'),phone:icon('<path d="M7 3 3 7c1 7 7 13 14 14l4-4-5-4-3 3-5-5 3-3Z"/>'),panel:icon('<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M9 9v12"/>'),bell:icon('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>')};
  const host=document.createElement('div');host.id='lead-radar-extension';host.style.cssText='position:fixed!important;left:16px!important;bottom:16px!important;z-index:2147483647!important;direction:rtl!important;max-width:calc(100vw - 32px)!important';
  const root=host.attachShadow({mode:'closed'});
  root.innerHTML=`<style>
  *{box-sizing:border-box} .box{width:304px;max-width:calc(100vw - 32px);background:linear-gradient(165deg,rgba(15,23,42,0.97),rgba(9,13,22,0.98));backdrop-filter:blur(18px);color:#f8fafc;border:1px solid rgba(129,140,248,0.32);border-radius:18px;box-shadow:0 20px 50px rgba(0,0,0,0.62),0 0 0 1px rgba(255,255,255,0.04) inset;font:12px/1.8 Tahoma,Arial;direction:rtl;overflow:hidden}
  .top{display:flex;align-items:center;justify-content:space-between;padding:12px 15px;border-bottom:1px solid rgba(255,255,255,0.08);background:rgba(129,140,248,0.06)}.brand{display:flex;align-items:center;gap:8px;font-weight:700;letter-spacing:-0.01em}.brand svg{color:#a5b4fc}.version{font:600 10px Arial;color:#a5b4fc;background:rgba(129,140,248,0.16);border:1px solid rgba(129,140,248,0.28);border-radius:999px;padding:1px 7px;margin-inline-start:2px}.body{padding:12px 14px}svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}
  p{color:#94a3b8;margin:6px 0 10px;font-size:11px}button{display:flex;justify-content:center;align-items:center;gap:7px;width:100%;border:1px solid transparent;border-radius:11px;background:linear-gradient(135deg,#818cf8,#6366f1);color:#fff;font:700 12px Tahoma;padding:9px 12px;cursor:pointer;min-height:40px;margin:7px 0;transition:transform .12s,filter .15s;box-shadow:0 6px 18px rgba(99,102,241,0.28)}button:hover:not(:disabled){filter:brightness(1.09);transform:translateY(-1px)}button:focus-visible,summary:focus-visible,input:focus-visible{outline:2px solid #a5b4fc;outline-offset:2px}button:disabled{opacity:.5;cursor:wait;transform:none}.secondary{background:rgba(255,255,255,0.06);color:#e2e8f0;border-color:rgba(255,255,255,0.12);box-shadow:none}.secondary:hover:not(:disabled){background:rgba(255,255,255,0.1)}.small{width:28px;min-height:28px;padding:0;margin:0;background:rgba(255,255,255,0.08);color:#cbd5e1;border-radius:8px;box-shadow:none}.connection{display:flex;align-items:center;gap:7px;color:#cbd5e1;font-size:10.5px;margin-bottom:8px;padding:6px 10px;border-radius:9px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.06)}.connection:before{content:'';width:7px;height:7px;background:#fbbf24;border-radius:50%;flex-shrink:0}.connection[data-ready=true]:before{background:#34d399;box-shadow:0 0 10px #34d399}.status{white-space:pre-wrap;overflow-wrap:anywhere;font-size:11px;color:#e2e8f0}.status:not(:empty){border-top:1px solid rgba(255,255,255,0.08);padding-top:10px;margin-top:10px}.error{color:#fda4af}.quota{font-size:10px;color:#94a3b8;margin-top:6px}.tools{display:flex;gap:6px}.tools button{font-size:10.5px;padding:8px}.progress{font-size:10.5px;color:#a5b4fc;margin:8px 0}.inline{display:flex;gap:6px}.inline button{flex:1}.inline .danger{color:#fda4af}details{margin:8px 0;color:#94a3b8;font-size:11px}summary{cursor:pointer;padding:6px 0}input[type=number]{width:100%;padding:9px;background:#0b111c;color:#f8fafc;border:1px solid rgba(255,255,255,0.14);border-radius:9px;font:inherit}button[hidden],div[hidden]{display:none!important}.auto-btn{font-size:11px;min-height:34px;padding:6px 10px}.auto-btn[data-on=true]{background:rgba(16,185,129,0.14);border-color:rgba(16,185,129,0.38);color:#6ee7b7}.speed-bar{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-top:6px}.speed-bar button{min-height:28px;padding:4px 2px;margin:0;font-size:10px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#cbd5e1;box-shadow:none}.speed-bar button.active{background:rgba(129,140,248,0.22);border-color:rgba(129,140,248,0.5);color:#e0e7ff}
  </style><section class="box" aria-label="دستیار رادار"><header class="top"><div class="brand">${icons.radar} رادار لید <span class="version" dir="ltr">${version}</span></div><button class="small" id="min" aria-label="جمع‌کردن یا بازکردن رادار">−</button></header><div class="body"><div id="connection" class="connection" role="status">بررسی اتصال…</div><p id="mode"></p><div id="batch"><button id="extract">شروع بررسی جزئیات</button><details><summary>تعداد آگهی</summary><input aria-label="تعداد آگهی" id="limit" type="number" min="1" max="100" value="20"></details></div><div id="contact"><button id="phone">${icons.phone} ثبت تماس کسب‌وکار</button><button id="auto-contact" type="button" class="secondary auto-btn" data-on="true">⚡ ثبت خودکار تماس: روشن</button><details><summary>روش دیگر ثبت تماس</summary><p>فقط اگر واقعاً رضایت مستقیم صاحب شماره را داری:</p><button class="secondary" id="consented-phone">ثبت با رضایت مستقیم</button></details></div><div class="inline"><button id="resume" class="secondary" hidden>حل کردم؛ ادامه</button><button id="stop" class="secondary danger" hidden>توقف صف</button></div><div id="progress" class="progress" role="status"></div><div class="speed-bar" role="group" aria-label="سرعت"><button type="button" data-interval="3" data-hourly="120" data-max="50">توربو ۳ث</button><button type="button" data-interval="5" data-hourly="80" data-max="40">سریع ۵ث</button><button type="button" data-interval="10" data-hourly="60" data-max="30">متعادل ۱۰ث</button><button type="button" data-interval="25" data-hourly="20" data-max="15">محتاط ۲۵ث</button></div><div class="tools"><button id="dashboard" class="secondary">${icons.panel} بازکردن اپ رادار</button><button id="notifications" class="secondary">${icons.bell} هشدار</button></div><details><summary>ابزار و بررسی اتصال</summary><button id="check-connection" class="secondary">بررسی اتصال</button><button id="capture" class="secondary">ثبت فقط جزئیات</button><button id="settings" class="secondary">تنظیم اتصال</button></details><div class="quota">هر سایت: حداکثر ۲۰ درخواست در ساعت · کپچا دستی</div><div id="status" class="status" role="status" aria-live="polite"></div></div></section>`;
  document.body.append(host);
  const find=id=>root.querySelector(id);
  const status=(message,error=false)=>{lastNotice=message;find('#status').textContent=message;find('#status').classList.toggle('error',error);};
  const action=(id,fn)=>find(id).addEventListener('click',async event=>{if(operationBusy)return;operationBusy=true;find(id).disabled=true;try{await fn(event);}catch(error){status(channelError(error),true);}finally{operationBusy=false;find(id).disabled=false;}});
  action('#extract',async()=>{status('خواندن نتایج بارگذاری‌شده…');await reader.ready('search');const lim=Number(find('#limit').value);const job=await send('start-run',{search:reader.search(lim),limit:lim});status(`صف ${job.total} آگهی شروع شد؛ پیشرفت در اپ و پنل نمایش داده می‌شود.`);});
  action('#capture',async()=>{const detail=location.pathname.startsWith('/v/');await reader.ready(detail?'detail':'search');const result=await send('capture',{payload:{source,mode:detail?'detail':'search',items:detail?[reader.detail()]:reader.search(100).items}});status(`${result.saved} تازه؛ ${result.duplicate} تکراری به‌روز شد.`);});
  const autoSavedUrls=new Set();let autoTimer=null,autoRunning=false,autoScheduledUrl='';
  async function checkAutoCapture(){
    if(autoRunning||operationBusy||document.hidden)return;
    const detail=location.pathname.startsWith('/v/');if(!detail)return;
    if(reader.blocked()||reader.contactHidden())return;
    const ad=reader.detail();if(!ad?.url)return;
    const key=ad.url.split('?')[0].replace(/\/$/,'');
    if(autoSavedUrls.has(key))return;
    let enabled=true;
    try{
      if(chrome.storage?.local){
        const stored=await chrome.storage.local.get(['autoCaptureContact','captureJob']);
        if(stored&&stored.autoCaptureContact===false)enabled=false;
        // Never collide with an active batch detail queue!
        const job=stored?.captureJob;
        if(job&&job.status==='running'&&job.source===source)enabled=false;
      }
    }catch{}
    if(!enabled)return;
    autoRunning=true;operationBusy=true;
    try{
      status('⚡ در حال استخراج و ثبت خودکار شماره تماس…');
      const res=await revealAndSave({basis:'public-business',confirmed:true,expectedUrl:ad.url});
      if(res?.saved){
        autoSavedUrls.add(key);
        const updated=reader.contactPhones();const num=updated[0]||'';
        status(`✅ شماره ${num?`(${num}) `:''}خودکار در بانک محلی ثبت شد.`);
        const btn=find('#phone');if(btn)btn.innerHTML=`${icons.phone} ثبت شد: ${num||'کسب‌وکار'}`;
      }
    }catch(err){
      if(err&&!/آگهی در زمان انتظار عوض شد|هنوز نوبت ثبت تماس نرسیده/.test(err.message)){
        status(channelError(err),true);
      }
    }finally{autoRunning=false;operationBusy=false;}
  }
  function scheduleAutoCapture(force=false){
    const current=location.href;
    if(!location.pathname.startsWith('/v/')){autoScheduledUrl='';clearTimeout(autoTimer);return;}
    if(!force&&autoScheduledUrl===current)return;
    autoScheduledUrl=current;
    clearTimeout(autoTimer);
    autoTimer=setTimeout(()=>void checkAutoCapture(),1800);
  }
  for(const [id,basis] of [['#phone','public-business'],['#consented-phone','direct-consent']])action(id,async()=>{
    const ad=reader.detail();if(!ad)throw new Error('آگهی هنوز آماده نیست.');
    find('#phone').disabled=true;find('#consented-phone').disabled=true;
    try{
      const res=await revealAndSave({basis,confirmed:true,expectedUrl:ad.url});
      if(res?.saved){
        autoSavedUrls.add(ad.url.split('?')[0].replace(/\/$/,''));
        const phones=reader.contactPhones();
        if(phones[0])find('#phone').innerHTML=`${icons.phone} ثبت شد: ${phones[0]}`;
      }
    }finally{find('#phone').disabled=false;find('#consented-phone').disabled=false;}
  });
  for(const id of ['settings','dashboard','stop','resume'])action('#'+id,async()=>{await send(id==='settings'?'options':id);});
  action('#notifications',async()=>{await send('options');status('در تنظیمات افزونه، اعلان را فعال و دکمهٔ تست اعلان را بزن.');});
  async function connection(){try{const state=await send('connection-status');find('#connection').textContent=state.connected?'متصل به اپ دسکتاپ و بانک محلی':state.message||'اتصال برقرار نیست';find('#connection').dataset.ready=String(state.connected===true);void syncLimits();}catch(error){find('#connection').textContent=channelError(error);find('#connection').dataset.ready='false';}}
  action('#check-connection',connection);
  const autoContactEl=find('#auto-contact');
  const setAutoUi=on=>{
    if(!autoContactEl)return;
    autoContactEl.dataset.on=String(on);
    autoContactEl.textContent=on?'⚡ ثبت خودکار تماس: روشن':'ثبت خودکار تماس: خاموش';
  };
  if(autoContactEl){
    try{chrome.storage?.local?.get('autoCaptureContact').then(r=>{if(r&&typeof r.autoCaptureContact==='boolean')setAutoUi(r.autoCaptureContact);}).catch(()=>{});}catch{}
    autoContactEl.addEventListener('click',async()=>{
      const next=autoContactEl.dataset.on!=='true';
      setAutoUi(next);
      try{await chrome.storage?.local?.set({autoCaptureContact:next});}catch{}
      status(next?'⚡ ثبت خودکار تماس آگهی روشن شد.':'ثبت خودکار تماس آگهی خاموش شد.');
      if(next)scheduleAutoCapture(true);
    });
  }
  for(const btn of root.querySelectorAll('.speed-bar button')){
    btn.addEventListener('click',async()=>{
      btn.disabled=true;
      try{
        const intervalMs=Number(btn.dataset.interval)*1000,hourlyBrowserLimit=Number(btn.dataset.hourly),maxBrowserAds=Number(btn.dataset.max);
        await send('configure-rate-limit',{rateLimit:{browserIntervalMs:intervalMs,hourlyBrowserLimit,maxBrowserAds}});
        await syncLimits();
        status(`⚡ سرعت روی ${btn.dataset.interval} ثانیه · سقف ${hourlyBrowserLimit}/ساعت تنظیم شد.`);
      }catch(error){status(channelError(error),true);}
      finally{btn.disabled=false;}
    });
  }
  find('#min').onclick=()=>{find('.body').hidden=!find('.body').hidden;find('#min').textContent=find('.body').hidden?'+':'−';};
  function mode(triggerAuto=false){const detail=location.pathname.startsWith('/v/'),search=location.pathname.startsWith('/s/'),hidden=detail&&reader.contactHidden();find('#batch').hidden=!search;find('#capture').hidden=!detail&&!search;find('#contact').hidden=!detail;if(!operationBusy){find('#phone').disabled=hidden;find('#consented-phone').disabled=hidden;}find('#mode').textContent=hidden?'آگهی‌گذار شماره را مخفی کرده؛ این آگهی فقط امکان چت دارد.':search?'جزئیات نتایجِ بارگذاری‌شده بررسی می‌شود.':detail?'تماس همین آگهی، با مبنای عمومی کسب‌وکار یا رضایت مستقیم.':'ورود از حساب‌های افزونه؛ کد فقط در خود سایت.';if(detail&&!hidden&&triggerAuto)scheduleAutoCapture();}
  function progress(job){find('#progress').textContent=job?`${job.topic||''} · ${job.processed}/${job.total} · ${job.message}`:'';find('#resume').hidden=job?.status!=='paused'||job.destinationRetired===true;find('#stop').hidden=!job||!['running','paused'].includes(job.status);}
  chrome.storage.local.get('captureJob').then(data=>progress(data.captureJob));
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'){if(changes.captureJob)progress(changes.captureJob.newValue);if(changes.rateLimitConfig)void syncLimits();if(changes.autoCaptureContact)setAutoUi(changes.autoCaptureContact.newValue!==false);}});
  const ready=()=>setTimeout(()=>send('ready').catch(error=>{if(!operationBusy&&!lastNotice)status(channelError(error),true);}),1000);
  function inspectBlock(){mode(false);const blocked=reader.blocked();if(blocked&&!lastBlocked){status('کپچا یا محدودیت سایت؛ در همین برگه دستی حل کن.',true);void alertBlock();}lastBlocked=blocked;}
  let blockTimer;const observer=new MutationObserver(()=>{clearTimeout(blockTimer);blockTimer=setTimeout(inspectBlock,800);});if(document.body)observer.observe(document.body,{childList:true,subtree:true});
  void syncLimits();mode(true);ready();void connection();inspectBlock();let lastUrl=location.href;
  const spaTimer=setInterval(()=>{if(lastUrl!==location.href){lastUrl=location.href;lastNotice='';lastBlocked=false;const btn=find('#phone');if(btn)btn.innerHTML=`${icons.phone} ثبت تماس کسب‌وکار`;status('');mode(true);ready();void connection();}},1000);
  window.addEventListener('pagehide',()=>{clearTimeout(autoTimer);clearTimeout(blockTimer);clearInterval(spaTimer);});
})();
