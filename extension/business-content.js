(() => {
  if(window!==window.top||document.getElementById('lead-radar-business-extension'))return;
  const reader=globalThis.LeadRadarBusinessReader;
  const send=async(action,extra={})=>{let response;try{response=await chrome.runtime.sendMessage({...extra,action,pageUrl:location.href,clientVersion:chrome.runtime.getManifest().version});}catch{throw new Error('ارتباط افزونه قطع شده؛ Reload افزونه و تازه‌سازی همین برگه لازم است.');}if(!response)throw new Error('افزونه پاسخ نداد؛ برگه را تازه کن.');if(response.error)throw new Error(response.error);return response.result;};
  let configuredInterval=30000;
  let configuredHourlyLimit=20;
  const refreshLimits=async()=>{
    try{
      if(!chrome.storage?.local)return;
      const stored=await chrome.storage.local.get('rateLimitConfig');
      const cfg=stored?.rateLimitConfig;
      if(cfg&&typeof cfg==='object'){
        const s=reader.source();
        const per=s?cfg.perSourceLimits?.[s]:null;
        configuredInterval=Math.max(1000,Math.min(60000,Number(per?.intervalMs??cfg.browserIntervalMs)||30000));
        configuredHourlyLimit=Math.max(5,Math.min(500,Number(per?.hourlyLimit??cfg.hourlyBrowserLimit)||20));
        const hintEl=find('hint');
        if(hintEl)hintEl.textContent=`فقط همین برگه · فاصله ${Math.round(configuredInterval/1000)} ثانیه · سقف ${configuredHourlyLimit} در ساعت`;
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
  *{box-sizing:border-box}.box{width:min(308px,calc(100vw - 36px));background:rgba(15,22,35,0.96);backdrop-filter:blur(12px);color:#f8fafc;border:1px solid rgba(129,140,248,0.28);border-radius:18px;box-shadow:0 16px 44px rgba(0,0,0,0.55);padding:16px;font:12px/1.8 Tahoma,Arial;direction:rtl}.top{display:flex;justify-content:space-between;align-items:center;color:#a5b4fc;font-weight:bold;padding-bottom:8px;border-bottom:1px solid rgba(255,255,255,0.08)}p{color:#94a3b8;margin:8px 0;font-size:11px}button{width:100%;min-height:42px;border:0;border-radius:10px;background:linear-gradient(135deg,#818cf8,#6366f1);color:#fff;font:bold 12px Tahoma;padding:10px;cursor:pointer;transition:filter .15s}button:hover:not(:disabled){filter:brightness(1.08)}button:disabled{opacity:.5;cursor:not-allowed}.small{width:30px;min-height:30px;background:rgba(255,255,255,0.06);color:#cbd5e1;padding:0;border-radius:8px}.secondary{margin-top:8px;background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.1);color:#e2e8f0}.scan-btn{margin-top:8px;background:rgba(52,211,153,0.14);border:1px solid rgba(52,211,153,0.35);color:#6ee7b7}.auto{display:flex;gap:9px;align-items:center;min-height:42px;padding:6px 0;margin-top:6px;cursor:pointer;font-size:11px;color:#e2e8f0}.auto input{accent-color:#818cf8;width:17px;height:17px}.hint{font-size:10px;margin:0 0 8px;color:#94a3b8}.status{font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere;color:#cbd5e1;border-top:1px solid rgba(255,255,255,0.08);padding-top:8px;margin-top:8px}.status:empty{display:none}.error{color:#fda4af}button:focus-visible,input:focus-visible{outline:2px solid #a5b4fc;outline-offset:2px}div[hidden],button[hidden]{display:none!important}
  </style><div class="box"><div class="top">◉ رادار لید ${chrome.runtime.getManifest().version}<button class="small" id="min" aria-label="جمع‌کردن رادار">−</button></div><div id="body"><p>استخراج دقیق کسب‌وکارهای نقشه و اصناف</p><button id="capture">ثبت تماس این کسب‌وکار</button><label class="auto"><input type="checkbox" id="auto"/>ثبت خودکار مکان انتخاب‌شده</label><p id="hint" class="hint">فقط همین برگه · شمارهٔ نمایان · کنترل ریت‌لیمیت فعال</p><button id="scan-list" class="scan-btn" hidden>🔍 اسکن و ثبت لیست نتایج باز</button><button id="stop-list" class="secondary" hidden>توقف ثبت لیست</button><button id="dashboard" class="secondary">پنل محلی و اکسل</button><p id="status" class="status" role="status" aria-live="polite"></p></div></div>`;
  document.body.append(host);const find=id=>root.querySelector('#'+id);
  find('min').onclick=()=>{find('body').hidden=!find('body').hidden;find('min').textContent=find('body').hidden?'+':'−';};
  find('dashboard').onclick=()=>send('dashboard').catch(error=>{find('status').textContent=error.message;});
  let working=false,timer=null,sample=null,nextAt=0,listRunning=false;
  const saved=new Set();
  const status=(message,error=false)=>{find('status').classList.toggle('error',error);find('status').textContent=message;};
  const stopAuto=()=>{find('auto').checked=false;if(timer)clearInterval(timer);timer=null;sample=null;};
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
  find('scan-list').onclick=async()=>{
    if(listRunning||working)return;
    await refreshLimits();
    let scanned;
    try{scanned=reader.scanSearchResults(50);}catch(err){status(err.message,true);return;}
    if(!scanned.items.length){status('کارت کسب‌وکاری در فهرست فعلی پیدا نشد؛ ابتدا نتایج نقشه را اسکرول/باز کن.',true);return;}
    listRunning=true;updateListButton();
    let ok=0,skipped=0,idx=0;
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
        if(reader.blocked()){listRunning=false;status('کپچا دیده شد؛ استخراج لیست متوقف شد.',true);void send('site-challenge').catch(()=>{});break;}
        try{const p=reader.read();if(p.url===item.url){loaded=p;break;}}catch{}
        await new Promise(r=>setTimeout(r,350));
      }
      if(!listRunning)break;
      if(!loaded){skipped++;continue;}
      const waitSlot=Math.max(0,nextAt-Date.now());
      if(waitSlot>0){
        status(`(${idx}/${scanned.items.length}) رعایت ریت‌لیمیت (${Math.ceil(waitSlot/1000)} ثانیه)…`);
        await new Promise(r=>setTimeout(r,waitSlot));
      }
      if(!listRunning)break;
      try{
        const res=await send('business-contact',{payload:loaded,automatic:true});
        if(res?.saved){saved.add(loaded.url);ok++;nextAt=Date.now()+configuredInterval;}
      }catch(err){
        if(/AUTO_COOLDOWN|HOURLY_LIMIT|کپچا/i.test(err.message)){listRunning=false;status(err.message,true);break;}
        skipped++;
      }
    }
    listRunning=false;updateListButton();
    if(ok>0)status(`✅ پایان استخراج لیست: ${ok} کسب‌وکار ثبت شد (${skipped} ردشده/بدون شماره).`);
  };
  find('auto').onchange=()=>{
    if(!find('auto').checked){stopAuto();try{chrome.storage?.local?.set({autoSaveMap:false});}catch{}status('ثبت خودکار خاموش است.');return;}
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
      chrome.storage.onChanged?.addListener((changes,area)=>{if(area==='local'&&changes.rateLimitConfig)void refreshLimits();});
    }
  }catch{}
  updateListButton();
  setInterval(updateListButton,1500);
  window.addEventListener('pagehide',()=>{stopAuto();listRunning=false;});
  find('capture').onclick=async()=>{
    if(working)return;working=true;find('capture').disabled=true;find('status').classList.remove('error');find('status').textContent='در حال ثبت در بانک محلی…';
    try{const result=await capture({confirmed:true,expectedUrl:reader.canonical()});find('status').textContent=result.duplicate?'تماس موجود به‌روز شد؛ تکراری اضافه نشد.':'نام، تماس عمومی و نشانی در بانک محلی ثبت شد.';find('capture').textContent='✅ ثبت شد';}
    catch(error){find('status').classList.add('error');find('status').textContent=error.message;}
    finally{working=false;find('capture').disabled=false;}
  };
})();
