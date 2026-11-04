(() => {
  if(window!==window.top||document.getElementById('lead-radar-business-extension'))return;
  const reader=globalThis.LeadRadarBusinessReader;
  const send=async(action,extra={})=>{let response;try{response=await chrome.runtime.sendMessage({...extra,action,pageUrl:location.href,clientVersion:chrome.runtime.getManifest().version});}catch{throw new Error('ارتباط افزونه قطع شده؛ Reload افزونه و تازه‌سازی همین برگه لازم است.');}if(!response)throw new Error('افزونه پاسخ نداد؛ برگه را تازه کن.');if(response.error)throw new Error(response.error);return response.result;};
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
  root.innerHTML=`<style>*{box-sizing:border-box}.box{width:min(290px,calc(100vw - 36px));background:#14151d;color:#efedf7;border:1px solid #353442;border-radius:16px;box-shadow:0 10px 36px #0007;padding:16px;font:12px/1.8 Tahoma;direction:rtl}.top{display:flex;justify-content:space-between;color:#c7b5ff;font-weight:bold}p{color:#b9b5c9;margin:10px 0}button{width:100%;min-height:44px;border:0;border-radius:9px;background:#c7b5ff;color:#241a37;font:bold 12px Tahoma;padding:10px;cursor:pointer}button:disabled{opacity:.5}.small{width:32px;min-height:32px;background:none;color:#aaa6bc;padding:0}.secondary{margin-top:8px;background:#252530;color:#e3dfef}.auto{display:flex;gap:9px;align-items:center;min-height:48px;padding:8px 0;margin-top:7px;cursor:pointer}.auto input{accent-color:#c7b5ff;width:18px;height:18px}.hint{font-size:10px;margin:0 0 10px;color:#aaa6bc}.status{font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere}.error{color:#ffb0ba}button:focus-visible,input:focus-visible{outline:2px solid #c7b5ff;outline-offset:3px}div[hidden]{display:none}</style><div class="box"><div class="top">◉ رادار لید ${chrome.runtime.getManifest().version}<button class="small" id="min" aria-label="جمع‌کردن رادار">−</button></div><div id="body"><p>تماس عمومیِ مکان انتخاب‌شده</p><button id="capture">ثبت تماس این کسب‌وکار</button><label class="auto"><input type="checkbox" id="auto"/>ثبت خودکار مکان انتخاب‌شده</label><p class="hint">فقط همین برگه · شمارهٔ نمایان · حداکثر ۲۰ ثبت خودکار در ساعت</p><button id="dashboard" class="secondary">پنل محلی و اکسل</button><p id="status" class="status" role="status" aria-live="polite"></p></div></div>`;
  document.body.append(host);const find=id=>root.querySelector('#'+id);
  find('min').onclick=()=>{find('body').hidden=!find('body').hidden;find('min').textContent=find('body').hidden?'+':'−';};
  find('dashboard').onclick=()=>send('dashboard').catch(error=>{find('status').textContent=error.message;});
  let working=false,timer=null,sample=null,nextAt=0;
  const saved=new Set();
  const status=(message,error=false)=>{find('status').classList.toggle('error',error);find('status').textContent=message;};
  const stopAuto=()=>{find('auto').checked=false;if(timer)clearInterval(timer);timer=null;sample=null;};
  const tick=async()=>{
    if(!find('auto').checked||working||document.hidden)return;
    try{
      if(reader.blocked()){
        stopAuto();status('کپچا؛ ثبت خودکار متوقف شد. دستی حل کن و دوباره فعالش کن.',true);
        void send('site-challenge').catch(()=>{});return;
      }
      let payload;
      try{payload=reader.read();}catch{sample=null;status('منتظر انتخاب یک مکان با شمارهٔ عمومیِ نمایان…');return;}
      if(saved.has(payload.url)){sample=null;status('این مکان ذخیره شده؛ مکان بعدی را خودت انتخاب کن.');return;}
      if(Date.now()<nextAt){sample=null;status('مکان آماده است؛ منتظر فاصلهٔ ۳۰ ثانیه‌ای ثبت…');return;}
      const fingerprint=JSON.stringify(payload);
      // Wait for two stable visible snapshots. Never traverse search results or reveal contacts.
      if(!sample||sample.fingerprint!==fingerprint){sample={fingerprint,at:Date.now()};status('در حال بررسی پایداری اطلاعات مکان…');return;}
      if(Date.now()-sample.at<1500)return;
      working=true;find('capture').disabled=true;status('در حال ذخیرهٔ خودکار تماس عمومی…');
      const result=await capture({confirmed:true,expectedUrl:payload.url,automatic:true});
      saved.add(result.url);nextAt=Date.now()+30000;sample=null;
      find('capture').textContent='✅ ثبت شد: '+(payload.phone||'کسب‌وکار');
      status(result.duplicate?'تماس موجود به‌روز شد؛ تکراری اضافه نشد.':'⚡ تماس عمومی و نشانی خودکار در بانک محلی ثبت شد.');
    }catch(error){stopAuto();status(error.message,true);}
    finally{working=false;find('capture').disabled=false;}
  };
  find('auto').onchange=event=>{
    if(!find('auto').checked){stopAuto();try{chrome.storage?.local?.set({autoSaveMap:false});}catch{}status('ثبت خودکار خاموش است.');return;}
    sample=null;status('⚡ ثبت خودکار همین برگه فعال شد؛ مکان موردنظر را انتخاب کن.');
    try{chrome.storage?.local?.set({autoSaveMap:true});}catch{}
    timer=setInterval(()=>void tick(),1600);void tick();
  };
  try{
    if(chrome.storage?.local){
      chrome.storage.local.get('autoSaveMap').then(res=>{
        if(res?.autoSaveMap===true&&!find('auto').checked){
          find('auto').checked=true;sample=null;status('⚡ ثبت خودکار فعال است؛ مکان موردنظر را انتخاب کن.');
          if(!timer)timer=setInterval(()=>void tick(),1600);void tick();
        }
      }).catch(()=>{});
    }
  }catch{}
  window.addEventListener('pagehide',stopAuto);
  find('capture').onclick=async event=>{
    if(working)return;working=true;find('capture').disabled=true;find('status').classList.remove('error');find('status').textContent='در حال ثبت در بانک محلی…';
    try{const result=await capture({confirmed:true,expectedUrl:reader.canonical()});find('status').textContent=result.duplicate?'تماس موجود به‌روز شد؛ تکراری اضافه نشد.':'نام، تماس عمومی و نشانی در بانک محلی ثبت شد.';find('capture').textContent='✅ ثبت شد';}
    catch(error){find('status').classList.add('error');find('status').textContent=error.message;}
    finally{working=false;find('capture').disabled=false;}
  };
})();
