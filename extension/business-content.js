(() => {
  if(window!==window.top||document.getElementById('lead-radar-business-extension'))return;
  const reader=globalThis.LeadRadarBusinessReader;
  const send=async(action,extra={})=>{let response;try{response=await chrome.runtime.sendMessage({...extra,action,pageUrl:location.href,clientVersion:chrome.runtime.getManifest().version});}catch(error){if(/context invalidated|message channel closed|message port closed|Receiving end|Could not establish/i.test(error?.message||''))throw new Error('ارتباط افزونه قطع شده؛ Reload افزونه و تازه‌سازی همین برگه لازم است.');throw error;}if(!response)throw new Error('افزونه پاسخ نداد؛ برگه را تازه کن.');if(response.error)throw new Error(response.error);return response.result;};
  let configuredInterval=30000;
  let configuredHourlyLimit=20;
  const refreshLimits=async()=>{
    try{
      if(!chrome.storage?.local)return;
      const s=reader.source();
      const paceKey=s?`business-auto-next-${s}`:'';
      const stored=await chrome.storage.local.get(paceKey?['rateLimitConfig',paceKey]:['rateLimitConfig']);
      const cfg=stored?.rateLimitConfig;
      if(paceKey&&Number(stored?.[paceKey])>nextAt)nextAt=Number(stored[paceKey]);
      if(cfg&&typeof cfg==='object'){
        const per=s?cfg.perSourceLimits?.[s]:null;
        configuredInterval=Math.max(1000,Math.min(60000,Number(per?.intervalMs??cfg.browserIntervalMs)||30000));
        configuredHourlyLimit=Math.max(5,Math.min(500,Number(per?.hourlyLimit??cfg.hourlyBrowserLimit)||20));
        if(nextAt>Date.now()+configuredInterval)nextAt=Date.now()+configuredInterval;
        const hintEl=find('hint');
        if(hintEl)hintEl.textContent=`فقط همین برگه · فاصله ${Math.round(configuredInterval/1000)} ثانیه · سقف ${configuredHourlyLimit} در ساعت`;
        for(const btn of root.querySelectorAll('.speed-bar button')){
          btn.classList.toggle('active',Number(btn.dataset.interval)*1000===configuredInterval&&Number(btn.dataset.hourly)===configuredHourlyLimit);
        }
      }
    }catch{}
  };
  async function capture({confirmed,expectedUrl,automatic=false}){
    if(confirmed!==true)throw new Error('ثبت تماس عمومی همین کسب‌وکار باید با انتخاب تو باشد.');
    if(reader.canonical()!==expectedUrl)throw new Error('صفحه با کسب‌وکار انتخاب‌شده تطابق ندارد.');
    let payload;try{payload=reader.read();}catch(error){if(/کپچا|captcha|تأیید امنیتی/i.test(error.message))await send('contact-alert',{message:'کپچا یا تأیید امنیتی سایت؛ حل دستی لازم است.'}).catch(()=>{});throw error;}
    const result=await send('business-contact',{payload,automatic});if(result?.saved!==true)throw new Error('ذخیرهٔ تماس عمومی تأیید نشد.');return {saved:true,source:payload.source,url:payload.url,duplicate:result.duplicate===true};
  }
  chrome.runtime.onMessage.addListener((message,sender,respond)=>{
    if(sender.id!==chrome.runtime.id)return;
    const execute=async()=>{
      if(message.command==='business-ready'){try{return {ready:Boolean(reader.canonical()&&document.querySelector('h1'))};}catch{return {ready:false,error:'صفحهٔ کسب‌وکار هنوز بارگذاری نشده است.'};}}
      if(message.command==='capture-business')return capture(message);
      throw new Error('دستور نامعتبر است.');
    };execute().then(respond).catch(error=>respond({error:error.message}));return true;
  });
  const host=document.createElement('div');host.id='lead-radar-business-extension';host.style.cssText='position:fixed!important;left:18px!important;bottom:18px!important;z-index:2147483647!important;direction:rtl!important';
  const root=host.attachShadow({mode:'closed'});
  root.innerHTML=`<style>
  *{box-sizing:border-box}.box{width:min(314px,calc(100vw - 36px));background:linear-gradient(165deg,rgba(15,23,42,0.97),rgba(9,13,22,0.98));backdrop-filter:blur(18px);color:#f8fafc;border:1px solid rgba(129,140,248,0.32);border-radius:18px;box-shadow:0 20px 50px rgba(0,0,0,0.62),0 0 0 1px rgba(255,255,255,0.04) inset;padding:15px;font:12px/1.8 Tahoma,Arial;direction:rtl}.top{display:flex;justify-content:space-between;align-items:center;color:#c7d2fe;font-weight:700;padding-bottom:10px;border-bottom:1px solid rgba(255,255,255,0.08)}p{color:#94a3b8;margin:8px 0;font-size:11px}button{width:100%;min-height:40px;border:0;border-radius:11px;background:linear-gradient(135deg,#818cf8,#6366f1);color:#fff;font:700 12px Tahoma;padding:9px 12px;cursor:pointer;transition:transform .12s,filter .15s;box-shadow:0 6px 18px rgba(99,102,241,0.28)}button:hover:not(:disabled){filter:brightness(1.09);transform:translateY(-1px)}button:disabled{opacity:.5;cursor:not-allowed;transform:none}.small{width:28px;min-height:28px;background:rgba(255,255,255,0.08);color:#cbd5e1;padding:0;border-radius:8px;box-shadow:none}.secondary{margin-top:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#e2e8f0;box-shadow:none}.secondary:hover:not(:disabled){background:rgba(255,255,255,0.1)}.scan-btn{margin-top:8px;background:rgba(16,185,129,0.15);border:1px solid rgba(16,185,129,0.38);color:#6ee7b7;box-shadow:none}.auto{display:flex;gap:9px;align-items:center;min-height:40px;padding:4px 0;margin-top:6px;cursor:pointer;font-size:11px;color:#e2e8f0}.auto input{accent-color:#818cf8;width:16px;height:16px}.hint{font-size:10px;margin:0 0 8px;color:#94a3b8}.status{font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere;color:#cbd5e1;border-top:1px solid rgba(255,255,255,0.08);padding-top:8px;margin-top:8px}.status:empty{display:none}.error{color:#fda4af}button:focus-visible,input:focus-visible{outline:2px solid #a5b4fc;outline-offset:2px}div[hidden],button[hidden]{display:none!important}.speed-bar{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-top:8px}.speed-bar button{min-height:28px;padding:4px 2px;font-size:10px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#cbd5e1;box-shadow:none}.speed-bar button.active{background:rgba(129,140,248,0.22);border-color:rgba(129,140,248,0.5);color:#e0e7ff}
  </style><div class="box"><div class="top">◉ رادار لید · <bdi dir="ltr">${chrome.runtime.getManifest().version}</bdi><button class="small" id="min" aria-label="جمع‌کردن رادار">−</button></div><div id="body"><p>استخراج دقیق کسب‌وکارهای نقشه و اصناف</p><button id="capture">ثبت تماس این کسب‌وکار</button><label class="auto"><input type="checkbox" id="auto"/>ثبت خودکار مکان انتخاب‌شده</label><p id="hint" class="hint">فقط همین برگه · شمارهٔ نمایان · کنترل ریت‌لیمیت فعال</p><div class="speed-bar" role="group" aria-label="سرعت"><button type="button" data-interval="3" data-hourly="120" data-max="50">توربو ۳ث</button><button type="button" data-interval="5" data-hourly="80" data-max="40">سریع ۵ث</button><button type="button" data-interval="10" data-hourly="60" data-max="30">متعادل ۱۰ث</button><button type="button" data-interval="25" data-hourly="20" data-max="15">محتاط ۲۵ث</button></div><button id="scan-list" class="scan-btn" hidden>🔍 اسکن و ثبت لیست نتایج باز</button><button id="stop-list" class="secondary" hidden>توقف ثبت لیست</button><button id="dashboard" class="secondary">بازکردن اپ رادار</button><p id="status" class="status" role="status" aria-live="polite"></p></div></div>`;
  document.body.append(host);const find=id=>root.querySelector('#'+id);
  find('min').onclick=()=>{find('body').hidden=!find('body').hidden;find('min').textContent=find('body').hidden?'+':'−';};
  find('dashboard').onclick=()=>send('dashboard').catch(error=>{find('status').textContent=error.message;});
  let working=false,timer=null,sample=null,nextAt=0,listRunning=false;
  const saved=new Set();
  const status=(message,error=false)=>{find('status').classList.toggle('error',error);find('status').textContent=message;};
  const stopAuto=(persist=true)=>{find('auto').checked=false;if(timer)clearInterval(timer);timer=null;sample=null;if(persist)try{chrome.storage?.local?.set({autoSaveMap:false});}catch{}};
  const updateListButton=()=>{
    const isPlace=(()=>{try{reader.canonical();return true;}catch{return false;}})();
    find('scan-list').hidden=isPlace||listRunning;
    find('stop-list').hidden=!listRunning;
  };
  const tick=async()=>{
    updateListButton();
    if(!find('auto').checked||working||listRunning||document.hidden)return;
    try{
      if(reader.blocked()){
        stopAuto();status('کپچا؛ ثبت خودکار متوقف شد. دستی حل کن و دوباره فعالش کن.',true);
        void send('site-challenge').catch(()=>{});return;
      }
      let payload;
      try{payload=reader.read();}catch{sample=null;status('منتظر انتخاب یک مکان با شمارهٔ عمومیِ نمایان…');return;}
      if(saved.has(payload.url)){sample=null;status('این مکان ذخیره شده؛ مکان بعدی را خودت انتخاب کن.');return;}
      if(Date.now()<nextAt){sample=null;status(`مکان آماده است؛ منتظر فاصلهٔ ${Math.ceil((nextAt-Date.now())/1000)} ثانیه‌ای ثبت…`);return;}
      const fingerprint=JSON.stringify(payload);
      if(!sample||sample.fingerprint!==fingerprint){sample={fingerprint,at:Date.now()};status('در حال بررسی پایداری اطلاعات مکان…');return;}
      if(Date.now()-sample.at<1500)return;
      working=true;find('capture').disabled=true;status('در حال ذخیرهٔ خودکار تماس عمومی…');
      const result=await capture({confirmed:true,expectedUrl:payload.url,automatic:true});
      await refreshLimits();
      saved.add(result.url);nextAt=Date.now()+configuredInterval;sample=null;
      find('capture').textContent='✅ ثبت شد: '+(payload.phone||'کسب‌وکار');
      status(result.duplicate?'تماس موجود به‌روز شد؛ تکراری اضافه نشد.':'⚡ تماس عمومی، شهر و جزئیات کامل خودکار در بانک محلی ثبت شد.');
    }catch(error){stopAuto();status(error.message,true);}
    finally{working=false;find('capture').disabled=false;}
  };
  find('stop-list').onclick=()=>{listRunning=false;updateListButton();status('ثبت مرحله‌ای لیست متوقف شد.');};
  const scrollFeedBeforeScan=async()=>{
    const feed=document.querySelector('div[role="feed"]');
    if(!feed)return;
    status('در حال بارگذاری بیشتر نتایج نقشه…');
    let prevHeight=0;
    for(let i=0;i<5;i++){
      feed.scrollTop=feed.scrollHeight;
      await new Promise(r=>setTimeout(r,850));
      if(feed.scrollHeight===prevHeight)break;
      prevHeight=feed.scrollHeight;
    }
  };
  find('scan-list').onclick=async()=>{
    if(listRunning||working)return;
    await refreshLimits();
    await scrollFeedBeforeScan();
    let scanned;
    try{scanned=reader.scanSearchResults(50);}catch(err){status(err.message,true);return;}
    if(!scanned.items.length){status('کارت کسب‌وکاری در فهرست فعلی پیدا نشد؛ ابتدا نتایج نقشه را اسکرول/باز کن.',true);return;}
    listRunning=true;updateListButton();
    let ok=0,skipped=0,idx=0,stoppedByLimit=false;
    for(const item of scanned.items){
      if(!listRunning)break;
      idx++;
      if(saved.has(item.url)){skipped++;continue;}
      status(`(${idx}/${scanned.items.length}) بازکردن: ${item.title}`);
      const cardLink=[...document.querySelectorAll('a[href]')].find(a=>{try{return reader.canonical(a.href)===item.url;}catch{return false;}});
      if(cardLink){cardLink.click();}
      else{skipped++;continue;}
      const waitDeadline=Date.now()+10000;
      let loaded=null;
      while(Date.now()<waitDeadline&&listRunning){
        if(reader.blocked()){listRunning=false;stoppedByLimit=true;status('کپچا دیده شد؛ استخراج لیست متوقف شد.',true);void send('site-challenge').catch(()=>{});break;}
        try{const p=reader.read();if(p.url===item.url){loaded=p;break;}}catch{}
        await new Promise(r=>setTimeout(r,350));
      }
      if(!listRunning)break;
      if(!loaded){skipped++;continue;}
      let waitSlot=Math.max(0,nextAt-Date.now());
      if(waitSlot>0){
        status(`(${idx}/${scanned.items.length}) رعایت ریت‌لیمیت (${Math.ceil(waitSlot/1000)} ثانیه)…`);
        const waitEnd=Date.now()+waitSlot;
        while(listRunning&&Date.now()<waitEnd){
          await new Promise(r=>setTimeout(r,Math.min(250,waitEnd-Date.now())));
        }
      }
      if(!listRunning)break;
      try{
        const res=await send('business-contact',{payload:loaded,automatic:true});
        if(res?.saved){saved.add(loaded.url);ok++;nextAt=Date.now()+configuredInterval;}
      }catch(err){
        if(/AUTO_COOLDOWN|HOURLY_LIMIT|کپچا/i.test(err.message)){listRunning=false;stoppedByLimit=true;status(err.message,true);break;}
        skipped++;
      }
    }
    listRunning=false;updateListButton();
    if(!stoppedByLimit){
      status(ok>0
        ?`✅ پایان اسکن لیست: ${ok} کسب‌وکار ثبت شد (${skipped} ردشده/بدون شماره).`
        :`پایان بررسی ${scanned.items.length} نتیجه؛ شمارهٔ عمومیِ قابل ثبتِ جدیدی پیدا نشد (${skipped} ردشده).`);
    }
  };
  find('auto').onchange=()=>{
    if(timer){clearInterval(timer);timer=null;}
    if(!find('auto').checked){stopAuto();status('ثبت خودکار خاموش است.');return;}
    sample=null;status('⚡ ثبت خودکار همین برگه فعال شد؛ مکان موردنظر را انتخاب کن.');
    try{chrome.storage?.local?.set({autoSaveMap:true});}catch{}
    timer=setInterval(()=>void tick(),1600);void tick();
  };
  void refreshLimits();
  try{
    if(chrome.storage?.local){
      chrome.storage.local.get('autoSaveMap').then(res=>{
        if(res?.autoSaveMap===true&&!find('auto').checked){
          find('auto').checked=true;sample=null;status('⚡ ثبت خودکار فعال است؛ مکان موردنظر را انتخاب کن.');
          if(!timer)timer=setInterval(()=>void tick(),1600);void tick();
        }
      }).catch(()=>{});
      chrome.storage.onChanged?.addListener((changes,area)=>{if(area==='local'){if(changes.rateLimitConfig)void refreshLimits();if(changes.autoSaveMap){const on=changes.autoSaveMap.newValue===true;if(find('auto').checked!==on){find('auto').checked=on;if(on){sample=null;if(!timer)timer=setInterval(()=>void tick(),1600);void tick();}else stopAuto();}}}});
    }
  }catch{}
  for(const btn of root.querySelectorAll('.speed-bar button')){
    btn.addEventListener('click',async()=>{
      btn.disabled=true;
      try{
        const intervalMs=Number(btn.dataset.interval)*1000,hourlyBrowserLimit=Number(btn.dataset.hourly),maxBrowserAds=Number(btn.dataset.max);
        await send('configure-rate-limit',{rateLimit:{browserIntervalMs:intervalMs,hourlyBrowserLimit,maxBrowserAds}});
        await refreshLimits();
        status(`⚡ سرعت روی ${btn.dataset.interval} ثانیه · سقف ${hourlyBrowserLimit}/ساعت تنظیم شد.`);
      }catch(error){status(error.message,true);}
      finally{btn.disabled=false;}
    });
  }
  updateListButton();
  let lastPlaceUrl=location.href;
  const listUiTimer=setInterval(()=>{if(location.href!==lastPlaceUrl){lastPlaceUrl=location.href;find('capture').textContent='ثبت تماس این کسب‌وکار';}updateListButton();},1500);
  window.addEventListener('pagehide',()=>{stopAuto(false);listRunning=false;clearInterval(listUiTimer);});
  find('capture').onclick=async()=>{
    if(working||listRunning)return;working=true;find('capture').disabled=true;find('status').classList.remove('error');find('status').textContent='در حال ثبت در بانک محلی…';
    try{const result=await capture({confirmed:true,expectedUrl:reader.canonical()});find('status').textContent=result.duplicate?'تماس موجود به‌روز شد؛ تکراری اضافه نشد.':'نام، تماس عمومی و نشانی در بانک محلی ثبت شد.';find('capture').textContent='✅ ثبت شد';}
    catch(error){find('status').classList.add('error');find('status').textContent=error.message;}
    finally{working=false;find('capture').disabled=false;}
  };
})();
