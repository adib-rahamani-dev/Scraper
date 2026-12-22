const LOCAL_API = 'http://127.0.0.1:4300';
const hosts = { divar: ['divar.ir','www.divar.ir'], sheypoor: ['sheypoor.com','www.sheypoor.com'] };
const businessHosts = {'google-maps':['google.com','www.google.com','maps.google.com'],neshan:['neshan.org','www.neshan.org'],balad:['balad.ir','www.balad.ir'],avval:['avval.ir','www.avval.ir']};
const labels={divar:'دیوار',sheypoor:'شیپور','google-maps':'گوگل مپ',neshan:'نشان',balad:'بلد',avval:'کتاب اول'};
const isRadarTabUrl=(rawUrl)=>{
  try{
    const u=new URL(rawUrl);
    if(u.origin===LOCAL_API||u.origin==='http://localhost:4300')return true;
    if(u.protocol!=='https:')return false;
    if(hosts.divar.includes(u.hostname)||hosts.sheypoor.includes(u.hostname))return true;
    if(businessHosts.neshan.includes(u.hostname)&&u.pathname.startsWith('/maps'))return true;
    if(businessHosts.balad.includes(u.hostname)||businessHosts.avval.includes(u.hostname))return true;
    if(u.hostname==='maps.google.com')return true;
    if((u.hostname==='google.com'||u.hostname==='www.google.com')&&u.pathname.startsWith('/maps'))return true;
    return false;
  }catch{return false;}
};
const radarTabQueryPatterns=[
  LOCAL_API+'/*',
  'http://localhost:4300/*',
  'https://divar.ir/*','https://www.divar.ir/*',
  'https://sheypoor.com/*','https://www.sheypoor.com/*',
  'https://www.google.com/maps/*','https://google.com/maps/*','https://maps.google.com/*',
  'https://neshan.org/maps/*','https://www.neshan.org/maps/*',
  'https://balad.ir/*','https://www.balad.ir/*',
  'https://avval.ir/*','https://www.avval.ir/*',
];
async function nativeUpdate(command){
  try{if(typeof chrome.runtime.sendNativeMessage!=='function')throw new Error();const response=await chrome.runtime.sendNativeMessage('ir.leadradar.updater',command);if(!response||response.error)throw new Error(response?.error||'به‌روزرسان پاسخ نداد.');return response.result;}
  catch(error){if(!error.message||/native messaging host|not found|not supported|disconnected|forbidden/i.test(error.message))throw new Error('میزبان به‌روزرسان نصب نیست یا آماده نشد؛ بستهٔ اولیهٔ ۴.۰ را یک‌بار نصب و افزونهٔ پوشهٔ نصب را بارگذاری کن.');throw error;}
}
async function watchDesktopUpdate(){
  const {desktopUpdatePending:pending}=await chrome.storage.local.get('desktopUpdatePending');if(!pending)return;
  if(pending.phase==='reload'){
    if(chrome.runtime.getManifest().version===pending.version){
      await chrome.storage.local.remove('desktopUpdatePending');await chrome.storage.local.set({desktopUpdateError:''});
      for(const snapshot of pending.tabs||[])try{const tab=await chrome.tabs.get(snapshot.id);if(tab.url===snapshot.url&&isRadarTabUrl(tab.url))await chrome.tabs.reload(tab.id);}catch{}
      return;
    }
    if(Date.now()-pending.startedAt>30000){
      await chrome.storage.local.set({desktopUpdateError:'اپ به‌روز شد، اما افزونه از پوشهٔ ثابت نصب بارگذاری نشده؛ یک‌بار پوشهٔ نصب را Load unpacked کن.'});
      await chrome.storage.local.remove('desktopUpdatePending');
      return;
    }
  }
  const retries=(pending.retries||0)+1;
  try{
    let state=await nativeUpdate({command:'status'});
    if(!state.busy&&Date.now()-pending.startedAt>30000&&(state.installedVersion!==pending.version||!state.ready)){state=await nativeUpdate({command:'recover',confirmed:true});if(state.installedVersion!==pending.version||!state.ready){await chrome.storage.local.set({desktopUpdateError:state.state?.message||'آپدیت کامل نشد؛ نسخهٔ قبلی محفوظ است.'});await chrome.storage.local.remove('desktopUpdatePending');return;}}
    if(state.state?.version===pending.version&&state.state?.status==='failed'){await chrome.storage.local.set({desktopUpdateError:state.state.message});await chrome.storage.local.remove('desktopUpdatePending');return;}
    if(state.installedVersion===pending.version&&state.ready){await chrome.storage.local.set({desktopUpdatePending:{...pending,phase:'reload',retries:0}});chrome.runtime.reload();return;}
    if(Date.now()-pending.startedAt>300000){
      await chrome.storage.local.set({desktopUpdateError:'زمان انتظار آماده‌شدن آپدیت پایان یافت؛ قفل آپدیت برداشته شد. وضعیت را دوباره بررسی کن.'});
      await chrome.storage.local.remove('desktopUpdatePending');
      return;
    }
    await chrome.storage.local.set({desktopUpdatePending:{...pending,retries:0}});
  }catch(error){
    await chrome.storage.local.set({desktopUpdateError:error.message});
    if(retries>=6||Date.now()-pending.startedAt>300000){
      await chrome.storage.local.remove('desktopUpdatePending');
      return;
    }
    await chrome.storage.local.set({desktopUpdatePending:{...pending,retries}});
  }
  await chrome.alarms.create('desktop-update-watch',{when:Date.now()+5000});
}
const notificationIcon='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAp0lEQVR4nO3WwQ2AMAwDwI7AEGzAfEzILqxQXvyaxI6pUKU8IiEozkGB0rb96Eqd9yWd3wpQgExDr6YBosZZCATwGrzbWUQIiAJH+xmEC0CCPBiCMAFoQISLMkIAMkXIXaQAzByiAGtcGoA+8RIAbY6OL8B6gN8fQnWpTQOQaWAB1nH5U6xcvQtQEfJipCA+W45HgVYw81rSAKuBV2juOj+ls6oABXgAomzqkIMmnU8AAAAASUVORK5CYII=';
let chain = Promise.resolve();
const serial = fn => { const result=chain.then(fn); chain=result.catch(()=>{}); return result; };
async function localOnly(){
  const state=await chrome.storage.local.get(['leadRadarEndpoint','captureJob','leadRadarToken']);
  if(state.leadRadarEndpoint===LOCAL_API)return;
  // Never send an old cloud token or an old run ID to a different database.
  await chrome.storage.local.remove('leadRadarToken');
  await chrome.storage.local.set({leadRadarEndpoint:LOCAL_API,configurationNotice:'نسخهٔ ۳ فقط محلی است؛ کلید اتصال را از پنل همین کامپیوتر بساز.'});
  const job=state.captureJob;
  if(job&&['running','paused'].includes(job.status)){
    job.status='paused';job.stage='idle';job.pausedAt ||= new Date().toISOString();job.message='صف مقصد قبلی نگه داشته شد؛ آن را متوقف و در پنل محلی اجرای تازه بساز.';job.destinationRetired=true;
    await jobSave(job);await badge(true);
    await chrome.alarms.clear('capture-step');await chrome.alarms.clear('capture-watch');
  }
}
function official(raw,source,kind) {
  const u=new URL(raw); if(u.protocol!=='https:' || u.username || u.password || u.port || !hosts[source]?.includes(u.hostname) || (kind && !u.pathname.startsWith(`/${kind}/`))) throw new Error('آدرس رسمی نامعتبر است.');
  if(kind==='v'){u.search='';u.hash='';} return u.href;
}
async function clampCooldowns(cfg){
  if(!cfg||typeof cfg!=='object')return;
  const allSources=['divar','sheypoor','google-maps','neshan','balad','avval'];
  const keys=allSources.flatMap(s=>[`capture-next-${s}`,`business-auto-next-${s}`]);
  const stored=await chrome.storage.local.get(keys);
  const now=Date.now(),updates={};
  for(const s of allSources){
    const per=cfg.perSourceLimits?.[s];
    const intervalMs=Math.max(1000,Math.min(60000,Number(per?.intervalMs??cfg.browserIntervalMs)||30000));
    for(const k of [`capture-next-${s}`,`business-auto-next-${s}`]){
      const val=Number(stored[k]||0);
      if(val>now+intervalMs)updates[k]=now+intervalMs;
    }
  }
  if(Object.keys(updates).length)await chrome.storage.local.set(updates);
}
async function syncRateLimitFromServer(rateLimit){
  if(rateLimit && typeof rateLimit==='object' && !Array.isArray(rateLimit)){
    const prev=(await chrome.storage.local.get('rateLimitConfig')).rateLimitConfig||{};
    const merged={...prev,...rateLimit};
    if(rateLimit.perSourceLimits && typeof rateLimit.perSourceLimits==='object'){
      merged.perSourceLimits={...(prev.perSourceLimits||{}),...rateLimit.perSourceLimits};
    }
    await chrome.storage.local.set({rateLimitConfig:merged});
    await clampCooldowns(merged).catch(()=>{});
    pushBridgeStatus();
    return merged;
  }
  return null;
}
async function effectiveLimits(source){
  const {rateLimitConfig:cfg}=await chrome.storage.local.get('rateLimitConfig');
  if(!cfg || typeof cfg!=='object')return {intervalMs:30000,hourlyLimit:20,maxAds:20};
  const perSource=cfg.perSourceLimits?.[source];
  const intervalMs=Math.max(1000,Math.min(60000,Number(perSource?.intervalMs??cfg.browserIntervalMs)||30000));
  const hourlyLimit=Math.max(5,Math.min(500,Math.round(Number(perSource?.hourlyLimit??cfg.hourlyBrowserLimit)||20)));
  const maxAds=Math.max(1,Math.min(100,Math.round(Number(perSource?.maxAds??cfg.maxBrowserAds)||20)));
  return {intervalMs,hourlyLimit,maxAds};
}
async function api(path,body,method='POST',timeout=25000) {
  await localOnly();const {leadRadarToken}=await chrome.storage.local.get('leadRadarToken');
  if(!leadRadarToken)throw new Error('کلید اتصال را در تنظیمات افزونه وارد کن.');
  let response;try{response=await fetch(LOCAL_API+path,{method,credentials:'omit',headers:{'content-type':'application/json',authorization:`Bearer ${leadRadarToken}`},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(timeout)});}catch{
    throw new Error('پنل محلی پاسخ نمی‌دهد؛ برنامهٔ Lead Radar را اجرا کن و اتصال را دوباره بررسی کن. [LOCAL_API_OFFLINE]');
  }
  const data=await response.json().catch(()=>({})); if(!response.ok)throw new Error(data.error||`خطای سرور (${response.status})`);
  if(data?.rateLimit)await syncRateLimitFromServer(data.rateLimit).catch(()=>{});
  return data;
}
const BASE_CAPABILITIES=['login-status','reveal-contact','business-capture','local-only','focus-contact','clear-contact-alert','location-filters','rate-limit-sync','desktop-bridge','skip-current'];
let bridgeWs=null,bridgeRetryTimer=null,bridgeRetryMs=2000,bridgePingTimer=null;
function stopBridgePing(){if(bridgePingTimer){clearInterval(bridgePingTimer);bridgePingTimer=null;}}
function startBridgePing(ws){
  stopBridgePing();
  bridgePingTimer=setInterval(()=>{
    try{
      if(bridgeWs!==ws||ws.readyState!==1){stopBridgePing();return;}
      ws.send(JSON.stringify({type:'ping',ts:Date.now()}));
    }catch{stopBridgePing();}
  },20000);
}
async function buildStatusPayload(){
  const state=await chrome.storage.local.get(['captureJob','leadRadarToken','lastContactAlert','configurationNotice','manualNotifications','notificationError','searchError','pendingSearch','rateLimitConfig']);
  const job=state.captureJob;
  return {
    connected:Boolean(state.leadRadarToken),
    endpoint:LOCAL_API,
    version:chrome.runtime.getManifest().version,
    capabilities:BASE_CAPABILITIES,
    rateLimitConfig:state.rateLimitConfig||null,
    searchError:state.searchError||'',
    preparingSearch:Boolean(state.pendingSearch),
    configurationNotice:state.configurationNotice||'',
    manualNotifications:state.manualNotifications===true,
    notificationError:state.notificationError||'',
    lastContactAlert:state.lastContactAlert?{source:state.lastContactAlert.source,message:state.lastContactAlert.message,url:state.lastContactAlert.url,kind:state.lastContactAlert.kind||'contact',pausedAt:state.lastContactAlert.pausedAt}:null,
    job:job?{id:job.id,source:job.source,status:job.status,processed:job.processed,total:job.total,index:job.index,message:job.message,pausedAt:job.pausedAt||'',resumable:job.status==='paused'&&!job.destinationRetired}:null,
  };
}
function pushBridgeStatus(){
  if(typeof WebSocket!=='function'||!bridgeWs||bridgeWs.readyState!==1)return;
  void buildStatusPayload().then(status=>{
    try{if(bridgeWs&&bridgeWs.readyState===1)bridgeWs.send(JSON.stringify({type:'status-update',version:chrome.runtime.getManifest().version,capabilities:BASE_CAPABILITIES,status}));}catch{}
  }).catch(()=>{});
}
function scheduleBridgeReconnect(){
  if(typeof WebSocket!=='function')return;
  if(bridgeRetryTimer)return;
  const delay=bridgeRetryMs;
  bridgeRetryMs=Math.min(20000,Math.round(bridgeRetryMs*1.6));
  bridgeRetryTimer=setTimeout(()=>{bridgeRetryTimer=null;void connectBridge();},delay);
}
async function ensurePairedToken(){
  const {leadRadarToken}=await chrome.storage.local.get('leadRadarToken');
  if(leadRadarToken)return leadRadarToken;
  try{
    const connection=await nativeUpdate({command:'connect'});
    if(/^[A-Za-z0-9_-]{43}$/.test(connection?.token||'')){
      await chrome.storage.local.set({leadRadarToken:connection.token,leadRadarEndpoint:LOCAL_API,configurationNotice:''});
      return connection.token;
    }
  }catch{}
  return '';
}
async function connectBridge(force=false){
  if(typeof WebSocket!=='function')return;
  if(force&&bridgeWs){try{bridgeWs.close();}catch{}bridgeWs=null;}
  if(bridgeWs&&(bridgeWs.readyState===0||bridgeWs.readyState===1))return;
  await localOnly();
  const token=await ensurePairedToken();
  if(!token)return;
  try{
    const wsUrl=`ws://127.0.0.1:4300/api/extension/ws?token=${encodeURIComponent(token)}`;
    const ws=new WebSocket(wsUrl);
    bridgeWs=ws;
    ws.onopen=()=>{
      bridgeRetryMs=2000;
      startBridgePing(ws);
      void buildStatusPayload().then(status=>{
        try{if(ws.readyState===1)ws.send(JSON.stringify({type:'hello',version:chrome.runtime.getManifest().version,capabilities:BASE_CAPABILITIES,status}));}catch{}
      }).catch(()=>{});
    };
    ws.onmessage=event=>{
      void (async()=>{
        let msg;try{msg=JSON.parse(String(event.data||''));}catch{return;}
        if(msg?.type==='pong'||msg?.type==='ping'){if(msg.type==='ping'&&ws.readyState===1)try{ws.send(JSON.stringify({type:'pong',ts:Date.now()}));}catch{}return;}
        if(msg?.type==='rate-limit-updated'&&msg.rateLimit){await syncRateLimitFromServer(msg.rateLimit).catch(()=>{});return;}
        if(msg?.type!=='bridge-command'||!msg.id||!msg.action)return;
        try{
          const payload=msg.payload&&typeof msg.payload==='object'?msg.payload:{};
          const result=await handleExtensionCommand({...payload,action:msg.action},{id:chrome.runtime.id,url:LOCAL_API+'/'});
          if(ws.readyState===1)ws.send(JSON.stringify({type:'bridge-response',id:msg.id,result}));
        }catch(error){
          if(ws.readyState===1)ws.send(JSON.stringify({type:'bridge-response',id:msg.id,error:error?.message||'اجرای فرمان با خطا مواجه شد.'}));
        }
      })();
    };
    ws.onclose=()=>{if(bridgeWs===ws){bridgeWs=null;stopBridgePing();}scheduleBridgeReconnect();};
    ws.onerror=()=>{try{ws.close();}catch{}};
  }catch{
    bridgeWs=null;
    scheduleBridgeReconnect();
  }
}
const jobGet=async()=> (await chrome.storage.local.get('captureJob')).captureJob;
const jobSave=async job=>{await chrome.storage.local.set({captureJob:job});pushBridgeStatus();};
async function holdForSelectedContact(source,url,tabId,requestId){
  const job=await jobGet();if(!job||job.source!==source||job.status!=='running')return;
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(requestId||''))throw new Error('برای ثبت تماس کنار صف، افزونه و برگه را به‌روز و تازه کن. [CONTACT_CLIENT_OLD]');
  if(job.contactHold){
    if(job.contactHold.expiresAt<=Date.now()){await finishSelectedContact(job.contactHold,false,'ثبت تماس قبلی کامل نشد؛ برای حفظ آگهی، صف متوقف ماند.');throw new Error('ثبت تماس قبلی منقضی شد؛ وضعیت صف را بررسی کن.');}
    if(job.contactHold.requestId!==requestId||job.contactHold.tabId!==tabId||job.contactHold.url!==url)throw new Error('یک ثبت تماس دیگر در حال انجام است؛ صبر کن. [CONTACT_BUSY]');
    return;
  }
  job.contactHold={source,url,tabId,requestId,expiresAt:Date.now()+120000,saved:false};
  job.stage='idle';job.reuseTab=true;job.message='مکث موقت صف برای ثبت تماس انتخاب‌شده؛ پس از ذخیره ادامه می‌یابد.';
  await jobSave(job);await chrome.alarms.clear('capture-step');await chrome.alarms.clear('capture-watch');
  await chrome.alarms.create('contact-watch',{when:job.contactHold.expiresAt});await runUpdate(job).catch(()=>{});
}
async function finishSelectedContact(selection,success,message='ثبت تماس انجام نشد؛ صف برای بررسی محفوظ ماند.'){
  const job=await jobGet(),hold=job?.contactHold;
  if(!hold||hold.source!==selection.source||hold.tabId!==selection.tabId||hold.url!==selection.url||hold.requestId!==selection.requestId)return {resumed:false};
  const resume=success===true&&hold.saved===true&&job.status==='running'&&!job.destinationRetired&&job.api===LOCAL_API;
  delete job.contactHold;await chrome.alarms.clear('contact-watch');
  if(job.status!=='running'){await jobSave(job);return {resumed:false};}
  if(!resume){await pause(job,new Error(message));return {resumed:false};}
  job.stage='idle';job.reuseTab=true;job.message='تماس انتخابی ذخیره شد؛ ادامهٔ صف با همان محدودیت زمانی.';
  await jobSave(job);await runUpdate(job).catch(()=>{});await chrome.alarms.create('capture-step',{when:Date.now()+1000});return {resumed:true};
}
async function hourlyBudget(source){
  const {hourlyLimit}=await effectiveLimits(source);
  const key=`capture-hour-${source}`,now=Date.now();
  const stored=(await chrome.storage.local.get(key))[key];
  const times=(Array.isArray(stored)?stored:[]).filter(value=>Number.isFinite(value)&&value>now-3600000&&value<=now).sort((a,b)=>a-b);
  return {key,times,hourlyLimit,remaining:Math.max(0,hourlyLimit-times.length),nextAt:times.length>=hourlyLimit?times[times.length-hourlyLimit]+3600000:now};
}
async function reserveHourlySlot(source){
  const budget=await hourlyBudget(source);
  if(!budget.remaining)throw new Error(`سقف ${Number(budget.hourlyLimit).toLocaleString('fa-IR')} درخواست در ساعت برای ${labels[source]||source} پر شده؛ ${Math.max(1,Math.ceil((budget.nextAt-Date.now())/60000))} دقیقه دیگر تلاش کن. [HOURLY_LIMIT]`);
  await chrome.storage.local.set({[budget.key]:[...budget.times,Date.now()]});
}
async function collectQuotaTelemetry(){
  const allSources=['divar','sheypoor','google-maps','neshan','balad','avval'];
  const result=[];
  for(const s of allSources){
    const budget=await hourlyBudget(s);
    const {intervalMs}=await effectiveLimits(s);
    const paceKey=hosts[s]?`capture-next-${s}`:`business-auto-next-${s}`;
    const nextSlotAt=Number((await chrome.storage.local.get(paceKey))[paceKey]||0);
    result.push({
      source:s,
      label:labels[s]||s,
      usedInLastHour:budget.times.length,
      hourlyLimit:budget.hourlyLimit,
      remaining:budget.remaining,
      intervalMs,
      nextSlotInMs:Math.max(0,nextSlotAt-Date.now()),
      nextResetAt:budget.times.length?new Date(budget.nextAt).toISOString():null,
    });
  }
  return result;
}
const isManualBlock=message=>/کپچا|captcha|تأیید امنیتی|verify|دسترسی.*محدود|محدودیت دسترسی|تعداد درخواست/i.test(String(message||''));
async function selectedPage(sender,source,expectedUrl){
  if(!hosts[source]||!sender.tab||sender.frameId>0)throw new Error('ثبت تماس فقط از برگهٔ اصلی همان آگهی ممکن است.');
  const tab=await chrome.tabs.get(sender.tab.id);
  const actual=official(tab.url,source,'v');
  if(actual!==official(expectedUrl,source,'v'))throw new Error('آگهی برگه تغییر کرده است؛ صفحه را تازه و همان آگهی را دوباره انتخاب کن.');
  return actual;
}
async function selectedBusinessPage(sender,source,expectedUrl){
  if(!businessHosts[source]||!sender.tab||sender.frameId>0)throw new Error('صفحهٔ اصلی یک کسب‌وکار را انتخاب کن.');
  const tab=await chrome.tabs.get(sender.tab.id),actual=businessOfficial(tab.url,source,true);
  if(actual!==businessOfficial(expectedUrl,source,true))throw new Error('اطلاعات با کسب‌وکار فعلی تطابق ندارد.');
  return actual;
}
async function badge(paused){try{await chrome.action.setBadgeText({text:paused?'!':''});if(paused)await chrome.action.setBadgeBackgroundColor({color:'#B87524'});}catch{}}
async function runUpdate(job) {if(job.destinationRetired||job.api!==LOCAL_API)return;await api(`/api/extension/runs/${job.id}`,{status:job.status,processed:job.processed,failed:job.failed,message:job.message},'PATCH'); }
async function notifyManual(source,message,url,tabId,kind='contact'){
  const state=await chrome.storage.local.get(['lastContactAlert','manualNotifications']);
  const previous=state.lastContactAlert;
  const alert={source,message:String(message).slice(0,400),url,tabId,kind,pausedAt:new Date().toISOString()};
  if(previous?.url===url&&previous.kind===kind&&previous.message===alert.message&&Date.now()-Date.parse(previous.pausedAt)<30000)return;
  await chrome.storage.local.set({lastContactAlert:alert});await badge(true);pushBridgeStatus();
  if(state.manualNotifications!==true)return;
  try{if(!await chrome.permissions.contains({permissions:['notifications']}))return;
    await chrome.notifications.create('radar-human-action',{type:'basic',iconUrl:notificationIcon,title:`رادار لید · ${labels[source]||source}`,message:'کپچا یا تأیید سایت نیاز به تو دارد. کلیک کن، در سایت حل کن و سپس ادامه را بزن.',priority:2,requireInteraction:true});
  }catch(error){await chrome.storage.local.set({notificationError:'هشدار دسکتاپ نمایش داده نشد؛ پنل را باز نگه دار.'});}
}
async function clearContactAlert(source){const {lastContactAlert}=await chrome.storage.local.get('lastContactAlert');if(lastContactAlert?.source===source){await chrome.storage.local.remove('lastContactAlert');pushBridgeStatus();await chrome.notifications?.clear('radar-human-action').catch(()=>{});const job=await jobGet();if(job?.status!=='paused')await badge(false);}}
async function ownedTab(source,url){
  const key=`ownedTab-${source}`;const state=await chrome.storage.local.get(key);let tab;
  if(Number.isInteger(state[key]))try{tab=await chrome.tabs.get(state[key]);const h=new URL(tab.url).hostname;if(!(hosts[source]||businessHosts[source])?.includes(h))tab=null;}catch{}
  if(tab){await chrome.tabs.update(tab.id,{url,active:true});return tab;}
  tab=await chrome.tabs.create({url:'about:blank',active:true});await chrome.storage.local.set({[key]:tab.id});await chrome.tabs.update(tab.id,{url});return tab;
}
function businessOfficial(raw,source,detail=false){
  const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port||!businessHosts[source]?.includes(u.hostname))throw new Error('آدرس رسمی نقشه نامعتبر است.');
  if(source==='google-maps'){
    if(!u.pathname.startsWith('/maps')&&u.hostname!=='maps.google.com')throw new Error('آدرس باید متعلق به Google Maps باشد.');
    const identified=/^\d{5,30}$/.test(u.searchParams.get('cid')||'')||/^[A-Za-z0-9_-]{6,200}$/.test(u.searchParams.get('query_place_id')||'');
    if(detail&&!(/^\/maps\/place\/[^/]+/.test(u.pathname)||(u.pathname.startsWith('/maps')&&identified)))throw new Error('صفحهٔ یک کسب‌وکار مشخص را باز کن، نه فهرست جست‌وجو.');
    if(detail){u.hostname='www.google.com';for(const key of [...u.searchParams.keys()])if(!['cid','query_place_id','api','query','data'].includes(key))u.searchParams.delete(key);u.searchParams.sort();}
  }else if(source==='avval'){
    if(detail&&(!u.pathname||u.pathname==='/'||/^\/search(?:\/|$)/i.test(u.pathname)))throw new Error('صفحهٔ یک کسب‌وکار مشخص را باز کن، نه فهرست جست‌وجو.');
    if(detail){u.hostname='avval.ir';u.search='';}
  }else if(detail&&!new RegExp(source==='neshan'?'^/maps/places/[^/]+(?:/[^/]+)?/?$':'^/p/[^/]+/?$').test(u.pathname))throw new Error('صفحهٔ یک کسب‌وکار مشخص را باز کن، نه فهرست جست‌وجو.');
  else if(detail)u.search='';if(detail)u.pathname=u.pathname.replace(/\/$/,'');u.hash='';return u.href;
}
async function pause(job,error) {
  const wasPaused=job.status==='paused';job.status='paused';job.stage='idle';job.message=error?.message||String(error);if(!wasPaused)job.pausedAt=new Date().toISOString();await jobSave(job);await badge(true);
  await chrome.alarms.clear('capture-step');await chrome.alarms.clear('capture-watch');
  await runUpdate(job).catch(()=>{});
  if(isManualBlock(job.message))await notifyManual(job.source,job.message,job.urls?.[job.index],job.tabId,'queue');
}
async function startRun(source,search,limit) {
  const previous=await jobGet();if(previous && ['running','paused'].includes(previous.status))throw new Error('اجرای قبلی را تمام یا متوقف کن.');
  const {maxAds}=await effectiveLimits(source);
  const searchUrl=official(search.context.searchUrl,source,'s');
  const urls=[...new Set(search.items.map(i=>official(i.url,source,'v')))].slice(0,Math.max(1,Math.min(maxAds,Number(limit)||maxAds)));
  if(!urls.length)throw new Error('نتیجه‌ای بارگذاری نشده است.');
  const run=await api('/api/extension/runs',{source,...search.context,searchUrl,total:urls.length});
  const job={...run,context:{...search.context,searchUrl},urls,index:0,stage:'idle',tabId:null,api:LOCAL_API};
  await jobSave(job);await badge(false);await chrome.alarms.create('capture-step',{when:Date.now()+1000});return job;
}
async function next() {
  await localOnly();
  const job=await jobGet();if(!job||job.status!=='running'||job.stage!=='idle'||job.contactHold)return;
  if(job.index>=job.urls.length){job.status=job.failed?'partial':'completed';job.message=`پایان: ${job.processed} آگهی کامل، ${job.failed} ناموفق`;await jobSave(job);await badge(false);await runUpdate(job);return;}
  if(job.api!==LOCAL_API||job.destinationRetired){await pause(job,new Error('این صف متعلق به مقصد قبلی است؛ اجرای محلی تازه بساز.'));return;}
  const {intervalMs}=await effectiveLimits(job.source);
  const paceKey=`capture-next-${job.source}`;
  const nextAt=Number((await chrome.storage.local.get(paceKey))[paceKey]||0);
  if(nextAt>Date.now()){job.message=`انتظار برای فاصلهٔ ${Math.round(intervalMs/1000)} ثانیه‌ای`;await jobSave(job);await chrome.alarms.create('capture-step',{when:nextAt});return;}
  const budget=await hourlyBudget(job.source);
  if(!budget.remaining){job.message=`سقف ${Number(budget.hourlyLimit).toLocaleString('fa-IR')} درخواست در ساعت این سایت پر شده؛ صف حفظ شده و بعداً ادامه می‌یابد.`;await jobSave(job);await chrome.alarms.create('capture-step',{when:budget.nextAt+1000});return;}
  await reserveHourlySlot(job.source);
  await chrome.storage.local.set({[paceKey]:Date.now()+intervalMs});
  job.stage='loading';job.message=`بازکردن آگهی ${job.index+1} از ${job.total}`;await jobSave(job);
  await chrome.alarms.create('capture-watch',{when:Date.now()+45000});
  try {
    if(job.reuseTab&&job.tabId!==null){
      job.reuseTab=false;let tab;try{tab=await chrome.tabs.get(job.tabId);}catch{job.tabId=null;}
      await jobSave(job);let matching=false;try{matching=Boolean(tab&&official(tab.url,job.source,'v')===job.urls[job.index]);}catch{}
      if(matching){await chrome.tabs.update(tab.id,{active:true});await collect(tab.id,tab.url);return;}
    }
    if(job.tabId!==null){
      try{await chrome.tabs.update(job.tabId,{url:job.urls[job.index],active:true});return;}
      catch{job.tabId=null;}
    }
    const tab=await chrome.tabs.create({url:'about:blank',active:true});job.tabId=tab.id;await jobSave(job);await chrome.tabs.update(tab.id,{url:job.urls[job.index]});
  }catch(error){await pause(job,error);}
}
async function collect(tabId,url) {
  const job=await jobGet();if(!job||job.status!=='running'||job.contactHold||job.stage!=='loading'||job.tabId!==tabId)return;
  let actual;try{actual=official(url,job.source,'v');}catch{return;}
  if(actual!==job.urls[job.index])return;
  job.stage='reading';await jobSave(job);
  try {
    const result=await Promise.race([
      chrome.tabs.sendMessage(tabId,{command:'detail',context:job.context}),
      new Promise((_,reject)=>setTimeout(()=>reject(new Error('زمان خواندن جزئیات این آگهی به پایان رسید؛ دوباره بررسی یا رد کن.')),25000)),
    ]);
    if(result?.error)throw new Error(result.error);if(!result?.ad||official(result.ad.url,job.source,'v')!==actual)throw new Error('اطلاعات برگه با آگهی انتخابی تطابق ندارد.');
    await api('/api/extension/capture',{source:job.source,mode:'detail',runId:job.id,items:[result.ad]});
    job.processed++;job.index++;job.stage='idle';job.message=`${job.processed} آگهی کامل از ${job.total}`;
    await jobSave(job);await runUpdate(job);await chrome.alarms.clear('capture-watch');await chrome.alarms.create('capture-step',{when:Date.now()+1000});
  }catch(error){await pause(job,error);}
}
async function dispatchLogin(tabId) {
  const key=`login-${tabId}`;const stored=await chrome.storage.session.get(key);const task=stored[key];
  if(!task||task.state!=='pending')return;
  if(Date.now()>task.expires){await chrome.storage.session.remove(key);return;}
  task.state='dispatching';await chrome.storage.session.set({[key]:task});
  let result;try{result=await chrome.tabs.sendMessage(tabId,{command:'login',phone:task.phone});}catch(error){result={error:error.message};}
  await chrome.storage.session.remove(key);await chrome.alarms.clear(`login-expire-${tabId}`);
  await chrome.storage.local.set({[`loginState-${task.source}`]:{state:result?.state||'error',message:result?.message||result?.error||'پیام سایت را بررسی کن.',updatedAt:Date.now()}});
}
async function handleExtensionCommand(message,sender){
    const own=sender.id===chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''));
    let panel=false;try{const u=new URL(sender.url);panel=sender.id===chrome.runtime.id&&(u.origin===LOCAL_API||u.origin==='http://localhost:4300');}catch{}
    let source;try{const u=new URL(sender.url);if(u.protocol==='https:')source=Object.keys({...hosts,...businessHosts}).find(s=>(hosts[s]||businessHosts[s]).includes(u.hostname));}catch{}
    if(sender.id!==chrome.runtime.id||(!own&&!source&&!panel))throw new Error('فرستنده نامعتبر است.');
    await localOnly();
    const action=message?.action;
    if((own||panel)&&['update-check','update-apply','update-status'].includes(action)){
      if(action==='update-status'){const local=await chrome.storage.local.get(['desktopUpdatePending','desktopUpdateError']);return {...local,...await nativeUpdate({command:'status'})};}
      if(action==='update-check')return nativeUpdate({command:'check'});
      if(message.confirmed!==true||!/^\d+\.\d+\.\d+$/.test(message.version||''))throw new Error('نسخه و تأیید به‌روزرسانی لازم است.');
      await serial(async()=>{const state=await chrome.storage.local.get(['captureJob','desktopUpdatePending']);if(state.desktopUpdatePending||['running','paused'].includes(state.captureJob?.status))throw new Error('ابتدا صف افزونه را تمام یا لغو کن؛ آپدیت وسط کار انجام نمی‌شود.');await chrome.storage.local.set({desktopUpdatePending:{version:message.version,startedAt:Date.now(),phase:'download'},desktopUpdateError:''});});
      try{
        const tabs=await chrome.tabs.query({url:radarTabQueryPatterns});
        const {desktopUpdatePending:pending}=await chrome.storage.local.get('desktopUpdatePending');await chrome.storage.local.set({desktopUpdatePending:{...pending,tabs:tabs.filter(tab=>isRadarTabUrl(tab.url)).map(tab=>({id:tab.id,url:tab.url}))}});
        const result=await nativeUpdate({command:'apply',version:message.version,confirmed:true});
        if(result?.applying){await chrome.alarms.create('desktop-update-watch',{when:Date.now()+5000});return result;}
        await chrome.storage.local.remove('desktopUpdatePending');return result;
      }catch(error){await chrome.storage.local.remove('desktopUpdatePending');await chrome.storage.local.set({desktopUpdateError:error.message});throw error;}
    }
    const {desktopUpdatePending}=await chrome.storage.local.get('desktopUpdatePending');
    if(desktopUpdatePending&&!['status','connection-status','options','dashboard','test-notification','rate-limit-status'].includes(action))throw new Error('برنامه و افزونه در حال آپدیت هستند؛ تا آماده‌شدن پنل صف تازه شروع نکن.');
    if((own||panel||source)&&action==='configure-rate-limit'){
      const cfg=message.rateLimit||message.config||message;
      const clean={};
      for(const k of ['crawlDelayMs','crawlJitterMs','maxConcurrency','maxPagesPerJob','browserIntervalMs','hourlyBrowserLimit','maxBrowserAds','adaptiveBackoff','maxLoginAttempts','lockoutMinutes','perSourceLimits']){
        if(cfg[k]!==undefined)clean[k]=cfg[k];
      }
      const merged=await syncRateLimitFromServer(clean);
      if(!panel&&merged){await api('/api/extension/rate-limit',merged,'POST',5000).catch(()=>{});}
      return {ok:true,rateLimit:merged,sources:await collectQuotaTelemetry()};
    }
    if((own||panel||source)&&action==='rate-limit-status'){
      const {rateLimitConfig}=await chrome.storage.local.get('rateLimitConfig');
      return {rateLimit:rateLimitConfig||null,sources:await collectQuotaTelemetry()};
    }
    if((own||panel)&&action==='reset-rate-limit'){
      const targetSource=message.source;
      const targets=targetSource?[targetSource]:['divar','sheypoor','google-maps','neshan','balad','avval'];
      for(const s of targets){
        await chrome.storage.local.remove(`capture-hour-${s}`);
        await chrome.storage.local.remove(`capture-next-${s}`);
        await chrome.storage.local.remove(`business-auto-next-${s}`);
      }
      return {ok:true,sources:await collectQuotaTelemetry()};
    }
    if((own||panel)&&action==='manual-contact'){
      return await api('/api/extension/manual-contact',message.payload||message,'POST',10000);
    }
    if(own&&action==='capture-active-tab'){
      const tabs=await chrome.tabs.query({active:true,currentWindow:true});
      const tab=tabs[0];
      if(!tab?.id||!tab.url)throw new Error('ابتدا یک برگهٔ دیوار، شیپور، گوگل مپ، نشان، بلد یا کتاب اول را باز کن.');
      let u;try{u=new URL(tab.url);}catch{throw new Error('آدرس برگهٔ فعلی قابل خواندن نیست.');}
      const adSource=Object.keys(hosts).find(s=>hosts[s].includes(u.hostname));
      if(adSource){
        if(u.pathname.startsWith('/v/')){
          const expectedUrl=official(tab.url,adSource,'v');
          const result=await chrome.tabs.sendMessage(tab.id,{command:'reveal-contact',basis:message.basis||'public-business',confirmed:true,expectedUrl,requestId:'popup-'+Date.now().toString(36)});
          if(result?.error)throw new Error(result.error);
          return {mode:'detail-contact',source:adSource,...result};
        }
        if(u.pathname.startsWith('/s/')){
          const found=await chrome.tabs.sendMessage(tab.id,{command:'search',limit:Math.max(1,Math.min(100,Number(message.limit)||20))});
          if(found?.error)throw new Error(found.error);
          const items=found?.search?.items||[];
          if(!items.length)throw new Error('آگهی‌ای در صفحهٔ فعلی پیدا نشد؛ کمی اسکرول کن.');
          const saved=await api('/api/extension/capture',{source:adSource,mode:'search',items});
          return {mode:'search-batch',source:adSource,...saved};
        }
        throw new Error('در دیوار یا شیپور، صفحهٔ یک آگهی (/v/) یا فهرست جست‌وجو (/s/) را باز کن.');
      }
      const bizSource=Object.keys(businessHosts).find(s=>businessHosts[s].includes(u.hostname));
      if(bizSource){
        const expectedUrl=businessOfficial(tab.url,bizSource,true);
        const result=await chrome.tabs.sendMessage(tab.id,{command:'capture-business',expectedUrl,confirmed:true});
        if(result?.error)throw new Error(result.error);
        return {mode:'business-contact',source:bizSource,...result};
      }
      throw new Error('برگهٔ فعلی جزو سایت‌های پشتیبانی‌شده نیست.');
    }
    if(action==='connection-status'&&(own||source||panel)){
      const token=await ensurePairedToken();
      try{await api('/api/extension/ping',undefined,'GET',3000);void connectBridge();const limits=source?await effectiveLimits(source):null;return {connected:true,serverOnline:true,version:chrome.runtime.getManifest().version,limits};}
      catch(error){return {connected:false,configured:Boolean(token),serverOnline:false,version:chrome.runtime.getManifest().version,message:error.message};}
    }
    if(action==='site-challenge'&&source&&sender.tab){
      const tab=await chrome.tabs.get(sender.tab.id);
      const job=await jobGet();
      if(job?.source===source&&job.tabId===sender.tab.id&&job.status==='running'){
        await serial(async()=>{const current=await jobGet();if(current?.source===source&&current.tabId===sender.tab.id&&current.status==='running')await pause(current,new Error('کپچا یا محدودیت دسترسی سایت؛ صف حفظ شد، در همان برگه دستی حل کن.'));});return {paused:true};
      }
      let url;try{url=businessHosts[source]?businessOfficial(tab.url,source,true):official(tab.url,source,'v');}catch{return {ignored:true};}
      await notifyManual(source,'کپچا یا تأیید امنیتی سایت؛ حل دستی لازم است.',url,sender.tab.id);return {notified:true};
    }
    if(action==='contact-alert'&&source&&sender.tab){
      const url=businessHosts[source]?await selectedBusinessPage(sender,source,message.pageUrl||sender.url):await selectedPage(sender,source,message.pageUrl||sender.url);
      if(message.clear===true){await clearContactAlert(source);return {};}
      if(!/کپچا|captcha|تأیید امنیتی|verify/i.test(String(message.message)))throw new Error('نوع هشدار نامعتبر است.');
      await notifyManual(source,'کپچا یا تأیید امنیتی سایت؛ حل دستی لازم است.',url,sender.tab.id);return {};
    }
    if(action==='business-contact'&&businessHosts[source]&&sender.tab)return serial(async()=>{
      const input=message.payload;const url=await selectedBusinessPage(sender,source,input?.url);
      if(input?.source!==source||input.confirmed!==true||input.contactSource!=='visible-public-business'||businessOfficial(input.url,source,true)!==url)throw new Error('اطلاعات با کسب‌وکار انتخاب‌شده تطابق ندارد.');
      if(message.automatic===true){
        const {intervalMs}=await effectiveLimits(source);
        const key=`business-auto-next-${source}`;
        const next=Number((await chrome.storage.local.get(key))[key]||0);
        if(next>Date.now())throw new Error(`فاصلهٔ ${Math.ceil((next-Date.now())/1000)} ثانیه‌ای ثبت خودکار این نقشه تمام نشده؛ بعداً دوباره فعال کن. [AUTO_COOLDOWN]`);
        await api('/api/extension/ping',undefined,'GET');
        await reserveHourlySlot(source);
        await chrome.storage.local.set({[key]:Date.now()+intervalMs});
      }
      const result=await api('/api/extension/business-contact',{...input,url});if(result.saved===true)await clearContactAlert(source);return result;
    });
    if(action==='contact-permit')return serial(async()=>{
      if(!hosts[source]||message.payload?.source!==source)throw new Error('ناسازگاری پیام ثبت تماس؛ افزونه را Reload و برگهٔ آگهی را تازه کن. [CONTACT_SOURCE]');
      if(message.payload.confirmed!==true||!['direct-consent','public-business'].includes(message.payload.basis))throw new Error('تأیید و مبنای مجاز ثبت تماس لازم است.');
      const url=await selectedPage(sender,source,message.payload.url);
      const {intervalMs}=await effectiveLimits(source);
      const key=`capture-next-${source}`;const next=Number((await chrome.storage.local.get(key))[key]||0);
      const budget=await hourlyBudget(source);if(!budget.remaining)throw new Error(`سقف ${Number(budget.hourlyLimit).toLocaleString('fa-IR')} درخواست در ساعت این سایت پر شده؛ بعداً دوباره تلاش کن. [HOURLY_LIMIT]`);
      await holdForSelectedContact(source,url,sender.tab.id,message.payload.requestId);
      if(next>Date.now()){
        if(message.payload.requestId)return {allowed:false,retryAt:next,intervalMs};
        throw new Error(`برای رعایت ریت‌لیمیت، ${Math.ceil((next-Date.now())/1000)} ثانیه دیگر تلاش کن.`);
      }
      // Check that storage is reachable before revealing a selected contact.
      await api('/api/extension/ping',undefined,'GET');
      await reserveHourlySlot(source);
      await chrome.storage.local.set({[key]:Date.now()+intervalMs});return {allowed:true,intervalMs};
    });
    if(action==='contact-finish'&&hosts[source]&&sender.tab)return serial(async()=>finishSelectedContact({source,tabId:sender.tab.id,url:official(message.url,source,'v'),requestId:message.requestId},message.success===true,String(message.message||'ثبت تماس انجام نشد؛ صف برای بررسی محفوظ ماند.').slice(0,300)));
    if(panel&&!['status','configure','configure-rate-limit','rate-limit-status','reset-rate-limit','login','login-status','reveal-contact','capture-business','search','stop','resume','focus','focus-contact','clear-contact-alert','options'].includes(action))throw new Error('دستور پنل نامعتبر است.');
    if(action==='locations'&&own)return api('/api/extension/locations',undefined,'GET');
    if(action==='login-status'&&(own||panel)){
      const results=[];
      for(const s of ['divar','sheypoor']){
        const candidates=await chrome.tabs.query({url:hosts[s].map(host=>`https://${host}/*`)});
        const tab=candidates.find(tab=>tab.active)||candidates.at(-1);
        let state={source:s,state:'not-open',message:'برگهٔ این سایت در همین مرورگر باز نیست'};
        if(tab)try{
          const result=await chrome.tabs.sendMessage(tab.id,{command:'login-status',inspect:true});state=result?.error?{source:s,state:'unknown',message:result.error}:{...result,source:s};
          if(s==='sheypoor'&&state.state==='unknown'&&!result?.error){
            const probe=await chrome.tabs.create({url:'https://www.sheypoor.com/session/myAccount/myListings/all',active:false});
            try{
              const deadline=Date.now()+12000;
              while(Date.now()<deadline){try{const checked=await chrome.tabs.sendMessage(probe.id,{command:'login-status',waitReady:true});if(checked?.error)throw new Error(checked.error);state={...checked,source:s};break;}catch(error){if(!/Receiving end|Could not establish|message port/.test(error.message))throw error;}await new Promise(resolve=>setTimeout(resolve,400));}
            }finally{await chrome.tabs.remove(probe.id).catch(()=>{});}
          }
        }catch{state={source:s,state:'unknown',message:'اسکریپت افزونه در برگه آماده نیست؛ برگه را تازه کن'};}
        results.push(state);
      }
      return {sites:results,version:chrome.runtime.getManifest().version};
    }
    if(action==='reveal-contact'&&(own||panel)){
      const s=message.source;if(!hosts[s]||message.confirmed!==true||!['direct-consent','public-business'].includes(message.basis))throw new Error('تأیید و مبنای مجاز ثبت تماس همین آگهی لازم است.');
      const url=official(message.url,s,'v');
      const candidates=await chrome.tabs.query({url:hosts[s].map(host=>`https://${host}/*`)});
      let tab=candidates.find(tab=>{try{return official(tab.url,s,'v')===url;}catch{return false;}});
      if(!tab)tab=await chrome.tabs.create({url,active:true});else await chrome.tabs.update(tab.id,{active:true});
      const requestId='panel-'+Date.now().toString(36)+'-'+tab.id;
      await serial(()=>holdForSelectedContact(s,url,tab.id,requestId));
      try{
      // Retry readiness only; dispatch the consequential contact click exactly once.
      let ready=false;const deadline=Date.now()+15000;
      while(Date.now()<deadline){try{const result=await chrome.tabs.sendMessage(tab.id,{command:'contact-ready'});if(result?.ready){ready=true;break;}if(result?.error&&!/هنوز|بارگذاری/.test(result.error))throw new Error(result.error);}catch(error){if(isManualBlock(error.message)){await notifyManual(s,error.message,url,tab.id);throw error;}if(!/Receiving end|Could not establish|message port|هنوز|بارگذاری/.test(error.message))throw error;}await new Promise(resolve=>setTimeout(resolve,400));}
      if(!ready)throw new Error('آگهی آماده نشد؛ برگهٔ سایت را تازه کن و نسخهٔ نصب‌شدهٔ افزونه را بررسی کن.');
      const result=await chrome.tabs.sendMessage(tab.id,{command:'reveal-contact',basis:message.basis,confirmed:true,expectedUrl:url,requestId});
      if(result?.error){if(/کپچا|captcha|تأیید امنیتی/i.test(result.error))await notifyManual(s,'کپچا یا تأیید امنیتی سایت؛ حل دستی لازم است.',url,tab.id);throw new Error(result.error);}if(result?.saved!==true)throw new Error('ذخیرهٔ شماره تأیید نشد.');await clearContactAlert(s);return result;
      }catch(error){await serial(()=>finishSelectedContact({source:s,url,tabId:tab.id,requestId},false,error.message));throw error;}
    }
    if(action==='capture-business'&&(own||panel)){
      const s=message.source;if(!businessHosts[s]||message.confirmed!==true)throw new Error('ثبت تماس عمومی همین کسب‌وکار باید با انتخاب تو باشد.');
      const specified=message.url?businessOfficial(message.url,s,true):'';
      await api('/api/extension/ping',undefined,'GET');
      const candidates=await chrome.tabs.query({url:businessHosts[s].map(host=>`https://${host}/*`)});
      const selected=candidates.filter(tab=>{try{businessOfficial(tab.url,s,true);return true;}catch{return false;}});
      if(!message.url&&selected.length!==1)throw new Error(selected.length?'چند مکان باز است؛ از دکمهٔ رادار روی همان نقشه ثبت کن یا لینک دقیق مکان را بده.':'اول صفحهٔ یک کسب‌وکار را در نقشه باز کن.');
      const url=specified||businessOfficial(selected[0].url,s,true);
      let tab=candidates.find(tab=>{try{return businessOfficial(tab.url,s,true)===url;}catch{return false;}});
      if(!tab)tab=await ownedTab(s,url);else await chrome.tabs.update(tab.id,{active:true});
      let ready=false;const deadline=Date.now()+15000;
      while(Date.now()<deadline){try{const result=await chrome.tabs.sendMessage(tab.id,{command:'business-ready'});if(result?.ready){ready=true;break;}if(result?.error&&!/بارگذاری|هنوز/.test(result.error))throw new Error(result.error);}catch(error){if(!/Receiving end|Could not establish|message port|بارگذاری|هنوز/.test(error.message))throw error;}await new Promise(resolve=>setTimeout(resolve,400));}
      if(!ready)throw new Error('صفحهٔ کسب‌وکار آماده نشد؛ آن را باز و افزونه را تازه کن.');
      const result=await chrome.tabs.sendMessage(tab.id,{command:'capture-business',expectedUrl:url,confirmed:true});
      if(result?.error){if(/کپچا|captcha|تأیید امنیتی/i.test(result.error))await notifyManual(s,'کپچا یا تأیید امنیتی سایت؛ حل دستی لازم است.',url,tab.id);throw new Error(result.error);}
      if(result?.saved!==true)throw new Error('ذخیرهٔ تماس عمومی تأیید نشد.');await clearContactAlert(s);return result;
    }
    if(action==='status'&&(own||panel)){
      return await buildStatusPayload();
    }
    if(action==='configure'&&panel){if(typeof message.token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(message.token))throw new Error('کلید اتصال نامعتبر است.');const job=await jobGet();if(job&&['running','paused'].includes(job.status)&&!job.destinationRetired)throw new Error('ابتدا اجرای فعال را متوقف کن.');await chrome.storage.local.set({leadRadarToken:message.token,leadRadarEndpoint:LOCAL_API,configurationNotice:''});void connectBridge(true);return {connected:true};}
    if(action==='save-local-token'&&own){if(typeof message.token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(message.token))throw new Error('کلید اتصال نامعتبر است.');const job=await jobGet();if(job&&['running','paused'].includes(job.status)&&!job.destinationRetired)throw new Error('ابتدا اجرای فعال را متوقف کن.');await chrome.storage.local.set({leadRadarToken:message.token,leadRadarEndpoint:LOCAL_API,configurationNotice:''});void connectBridge(true);return {connected:true};}
    if(action==='options'){await chrome.runtime.openOptionsPage();return {};}
    if(action==='test-notification'&&own){
      const {manualNotifications}=await chrome.storage.local.get('manualNotifications');
      if(!manualNotifications||!await chrome.permissions.contains({permissions:['notifications']}))throw new Error('ابتدا اجازهٔ اعلان را در تنظیمات افزونه فعال کن.');
      await chrome.notifications.create('radar-notification-test',{type:'basic',iconUrl:notificationIcon,title:'رادار · تست اعلان',message:'اعلان فعال است. هنگام کپچا، در همین مرورگر هشدار می‌گیری؛ سیستم باید بیدار باشد.',priority:2});return {sent:true};
    }
    if(action==='dashboard'&&(own||source)){
      try{const res=await api('/api/extension/focus-desktop',{},'POST',1500);if(res?.focused)return {focusedDesktop:true};}catch{}
      const tabs=await chrome.tabs.query({url:LOCAL_API+'/*'});if(tabs[0])await chrome.tabs.update(tabs[0].id,{active:true});else await chrome.tabs.create({url:LOCAL_API});return {};
    }
    if(action==='ready'&&sender.tab&&source){
      await dispatchLogin(sender.tab.id);
      await serial(async()=>{const pending=(await chrome.storage.local.get('pendingSearch')).pendingSearch;
        if(pending?.tabId===sender.tab.id){await chrome.storage.local.remove('pendingSearch');try{const found=await chrome.tabs.sendMessage(sender.tab.id,{command:'search',filters:pending.filters});if(found.error)throw new Error(found.error);await startRun(pending.source,found.search,pending.limit);}catch(error){await chrome.storage.local.set({searchError:error.message});if(/کپچا|captcha|محدودیت/i.test(error.message))await notifyManual(pending.source,error.message,(await chrome.tabs.get(sender.tab.id)).url,sender.tab.id);}}
        await collect(sender.tab.id,sender.url);
      });return {};
    }
    if(action==='login'&&(own||panel)){
      const phone=String(message.phone||'').replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[\s-]/g,'');if(!/^09\d{9}$/.test(phone))throw new Error('شمارهٔ همراه معتبر وارد کن.');
      for(const s of message.source==='both'?['divar','sheypoor']:[message.source]){
        if(!hosts[s])throw new Error('سایت نامعتبر است.');
        const candidates=await chrome.tabs.query({url:hosts[s].map(host=>`https://${host}/*`)});
        const existing=candidates.find(tab=>tab.active)||candidates.at(-1);
        if(existing)try{const state=await chrome.tabs.sendMessage(existing.id,{command:'login-status',inspect:true});if(['signed-in','awaiting-code'].includes(state?.state)){await chrome.storage.local.set({[`loginState-${s}`]:{state:state.state,message:state.message,updatedAt:Date.now()}});await chrome.tabs.update(existing.id,{active:true});continue;}}catch{/* A fresh official page remains the fallback, never an SMS retry. */}
        const tab=await chrome.tabs.create({url:'about:blank',active:true});
        await chrome.storage.session.set({[`login-${tab.id}`]:{source:s,phone,state:'pending',expires:Date.now()+120000}});
        await chrome.alarms.create(`login-expire-${tab.id}`,{when:Date.now()+120000});
        await chrome.storage.local.set({[`loginState-${s}`]:{state:'opening',message:'در حال بازکردن فرم رسمی…',updatedAt:Date.now()}});
        await chrome.tabs.update(tab.id,{url:s==='divar'?'https://divar.ir/':'https://www.sheypoor.com/session/myAccount/myListings/all'});
      }return {};
    }
    if(action==='search'&&(own||panel))return serial(async()=>{const s=message.source;if(!hosts[s]&&!businessHosts[s])throw new Error('سایت نامعتبر است.');
      const topic=String(message.topic||'').trim().slice(0,80);if(topic.length<2)throw new Error('موضوع را وارد کن.');
      if(businessHosts[s]){
        const query=[topic,String(message.city||'').replace(/^iran$/,'').slice(0,60)].filter(Boolean).join(' ');
        const raw=message.url||(s==='google-maps'?`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`:s==='neshan'?'https://neshan.org/maps':s==='avval'?`https://avval.ir/search/${encodeURIComponent(query.replace(/\s+/g,'-'))}`:'https://balad.ir/');
        const url=businessOfficial(raw,s);await ownedTab(s,url);return {opened:true,mode:'selected-public-business',requiresSiteSearch:!message.url&&s!=='google-maps'&&s!=='avval',query,message:s==='google-maps'||s==='avval'?'پس از انتخاب یک کسب‌وکار، دکمهٔ ثبت تماس عمومی یا اسکن لیست را بزن.':`در جست‌وجوی نقشه، «${query}» را وارد و یک کسب‌وکار را باز کن.`};
      }
      const pending=(await chrome.storage.local.get('pendingSearch')).pendingSearch;
      if(pending&&(!pending.expires||pending.expires>Date.now()))throw new Error('انتخاب محدودهٔ جست‌وجوی قبلی هنوز در جریان است؛ تا پایان یا پیام خطا صبر کن.');
      if(pending)await chrome.storage.local.remove('pendingSearch');
      const plan=message.url?{url:message.url}:await api('/api/extension/search-plan',{source:s,topic,city:message.city,district:message.district});
      if(!plan?.url)throw new Error('پنلِ محلی باید همراه افزونه آپدیت شود؛ برنامهٔ جست‌وجو دریافت نشد.');
      const raw=plan.url;
      const url=official(raw,s,'s');await api('/api/extension/ping',undefined,'GET');
      const previous=await jobGet();if(previous&&['running','paused'].includes(previous.status))throw new Error('ابتدا اجرای قبلی را متوقف یا تمام کن.');
      const key=`ownedTab-${s}`;const stored=await chrome.storage.local.get(key);let tab;
      if(Number.isInteger(stored[key]))try{const existing=await chrome.tabs.get(stored[key]);if(hosts[s].includes(new URL(existing.url).hostname))tab=existing;}catch{}
      if(!tab){tab=await chrome.tabs.create({url:'about:blank',active:true});await chrome.storage.local.set({[key]:tab.id});}
      await chrome.storage.local.set({pendingSearch:{tabId:tab.id,source:s,limit:message.limit,filters:plan.filters,expires:Date.now()+120000},searchError:''});await chrome.tabs.update(tab.id,{url,active:true});return {};
    });
    if(action==='start-run'&&source && message.search?.source===source)return serial(()=>startRun(source,message.search,message.limit));
    if(action==='focus'&&(own||panel))return serial(async()=>{
      const job=await jobGet();if(job?.status!=='paused')throw new Error('صف متوقف‌شده پیدا نشد.');
      const url=official(job.urls[job.index],job.source,'v');
      let tab;try{if(job.tabId!==null)tab=await chrome.tabs.get(job.tabId);}catch{}
      let matching=false;try{matching=Boolean(tab&&official(tab.url,job.source,'v')===url);}catch{}
      if(matching){await chrome.tabs.update(tab.id,{active:true});return {url};}
      tab=await chrome.tabs.create({url:'about:blank',active:true});job.tabId=tab.id;await jobSave(job);await chrome.tabs.update(tab.id,{url});return {url};
    });
    if(action==='focus-contact'&&(own||panel)){
      const {lastContactAlert}=await chrome.storage.local.get('lastContactAlert');if(!lastContactAlert)throw new Error('هشدار فعال وجود ندارد.');
      const {source:s,url}=lastContactAlert;const checked=businessHosts[s]?businessOfficial(url,s,true):official(url,s,'v');
      let tab;try{tab=await chrome.tabs.get(lastContactAlert.tabId);}catch{}
      let matching=false;try{matching=Boolean(tab&&(businessHosts[s]?businessOfficial(tab.url,s,true):official(tab.url,s,'v'))===checked);}catch{}
      if(matching)await chrome.tabs.update(tab.id,{active:true});else await chrome.tabs.create({url:checked,active:true});return {url:checked};
    }
    if(action==='clear-contact-alert'&&(own||panel)){
      const {lastContactAlert}=await chrome.storage.local.get('lastContactAlert');if(!lastContactAlert)return {cleared:true};
      if(message.source&&message.source!==lastContactAlert.source)throw new Error('هشدار با سایت انتخاب‌شده تطابق ندارد.');
      if(message.url){const s=lastContactAlert.source;const url=businessHosts[s]?businessOfficial(message.url,s,true):official(message.url,s,'v');if(url!==lastContactAlert.url)throw new Error('هشدار با صفحهٔ انتخاب‌شده تطابق ندارد.');}
      await clearContactAlert(lastContactAlert.source);return {cleared:true};
    }
    if(['stop','resume','skip-current'].includes(action)&&(own||panel))return serial(async()=>{const job=await jobGet();if(!job)return {};
      if(action==='skip-current'){
        if(!['running','paused'].includes(job.status)||job.index>=job.urls.length)throw new Error('آگهی فعالی برای رد کردن وجود ندارد.');
        delete job.contactHold;await chrome.alarms.clear('contact-watch');await chrome.alarms.clear('capture-watch');
        job.failed=(Number(job.failed)||0)+1;job.index=(Number(job.index)||0)+1;job.stage='idle';job.pausedAt='';job.status='running';job.reuseTab=false;
        job.message=`آگهی ناموفق رد شد (${job.failed} ردشده)؛ ادامهٔ صف…`;
        await jobSave(job);await badge(false);await runUpdate(job).catch(()=>{});
        await chrome.alarms.create('capture-step',{when:Date.now()+1000});return job;
      }
      if(action==='resume'&&job.contactHold&&job.contactHold.expiresAt>Date.now())throw new Error('ثبت تماس انتخابی هنوز در جریان است؛ صبر کن یا صف را لغو کن.');
      if(action==='resume'&&job.status!=='paused')throw new Error('فقط اجرای متوقف‌شده قابل ادامه است.');
      if(action==='resume'&&(job.destinationRetired||job.api!==LOCAL_API))throw new Error('صف مقصد قبلی قابل ادامه نیست؛ آن را متوقف و اجرای محلی تازه بساز.');
      delete job.contactHold;await chrome.alarms.clear('contact-watch');job.status=action==='stop'?'cancelled':'running';job.stage='idle';job.pausedAt='';job.reuseTab=action==='resume';job.message=action==='stop'?'اجرا متوقف شد':'ادامه از محل توقف پس از حل دستی';await jobSave(job);await badge(false);await runUpdate(job);
      await chrome.alarms.clear('capture-watch');if(action==='resume')await chrome.alarms.create('capture-step',{when:Date.now()+1000});await clearContactAlert(job.source);return job;});
    if(['capture','contact'].includes(action)){
      if(!hosts[source]||message.payload?.source!==source)throw new Error('پیام ثبت با سایت فعلی تطابق ندارد؛ افزونه و برگه را تازه کن. [CAPTURE_SOURCE]');
      if(action==='contact')await selectedPage(sender,source,message.payload?.ad?.url);
      const result=await api(action==='capture'?'/api/extension/capture':'/api/extension/contact',message.payload);
      if(action==='contact'&&result.saved===true){await clearContactAlert(source);await serial(async()=>{const job=await jobGet(),hold=job?.contactHold;if(hold&&hold.source===source&&hold.tabId===sender.tab.id&&hold.url===official(message.payload.ad.url,source,'v')&&hold.requestId===message.requestId){hold.saved=true;await jobSave(job);}});}return result;
    }
    const command=typeof action==='string'&&/^[a-z-]{1,40}$/.test(action)?action:'unknown';
    throw new Error(`فرمان «${command}» در افزونهٔ ${chrome.runtime.getManifest().version} قابل اجرا نیست؛ Reload افزونه و تازه‌سازی برگه لازم است. [COMMAND_UNSUPPORTED]`);
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  handleExtensionCommand(message,sender).then(result=>respond({result})).catch(error=>respond({error:error.message||'ارتباط ممکن نشد.'}));return true;
});
chrome.alarms.onAlarm.addListener(alarm=>{
  if(alarm.name==='bridge-keepalive'){void connectBridge();return;}
  if(alarm.name==='desktop-update-watch'){void watchDesktopUpdate();return;}
  void serial(async()=>{
  if(alarm.name.startsWith('login-expire-')){const id=Number(alarm.name.slice('login-expire-'.length));const key=`login-${id}`;const task=(await chrome.storage.session.get(key))[key];await chrome.storage.session.remove(key);if(task)await chrome.storage.local.set({[`loginState-${task.source}`]:{state:'error',message:'فرم ورود در زمان مقرر آماده نشد؛ شمارهٔ موقت پاک شد. سایت را بررسی و دوباره شروع کن.',updatedAt:Date.now()}});return;}
  const job=await jobGet();if(alarm.name==='contact-watch'&&job?.contactHold){if(job.contactHold.expiresAt<=Date.now())await finishSelectedContact(job.contactHold,false,'زمان ثبت تماس پایان یافت؛ صف از همان آگهی برای بررسی محفوظ ماند.');else await chrome.alarms.create('contact-watch',{when:job.contactHold.expiresAt});}
  else if(alarm.name==='capture-step')await next();
  else if(alarm.name==='capture-watch'&&job?.status==='running')await pause(job,new Error('برگه آماده نشد؛ سایت و اتصال را بررسی کن، سپس ادامه بده.'));
}).catch(async error=>{const job=await jobGet();if(job?.status==='running')await pause(job,error);});});
chrome.tabs.onRemoved.addListener(id=>{void chrome.storage.session.remove(`login-${id}`);void chrome.alarms.clear(`login-expire-${id}`);void serial(async()=>{const ps=(await chrome.storage.local.get('pendingSearch')).pendingSearch;if(ps?.tabId===id)await chrome.storage.local.remove('pendingSearch');let job=await jobGet();if(job?.contactHold?.tabId===id){await finishSelectedContact(job.contactHold,false,'برگهٔ ثبت تماس بسته شد؛ صف از همان نقطه محفوظ ماند.');job=await jobGet();}if(job?.tabId===id&&['running','paused'].includes(job.status)){job.tabId=null;await pause(job,new Error('برگهٔ استخراج بسته شد؛ ادامه یک برگهٔ تازه باز می‌کند.'));}});});
chrome.runtime.onStartup.addListener(()=>{void serial(async()=>{await localOnly();const job=await jobGet();if(job?.contactHold)await finishSelectedContact(job.contactHold,false,'مرورگر هنگام ثبت تماس دوباره باز شد؛ صف برای بررسی محفوظ ماند.');else if(job?.status==='running')await pause(job,new Error('مرورگر دوباره باز شده؛ برای ادامه دکمهٔ ادامه را بزن.'));await connectBridge();void watchDesktopUpdate();});});
chrome.runtime.onInstalled?.addListener(()=>{void serial(async()=>{
  await localOnly();const job=await jobGet();if(job?.contactHold)await finishSelectedContact(job.contactHold,false,'افزونه هنگام ثبت تماس به‌روز شد؛ صف برای بررسی محفوظ ماند.');
  const {desktopUpdatePending:pending}=await chrome.storage.local.get('desktopUpdatePending');
  if(pending?.phase==='reload'){
    if(chrome.runtime.getManifest().version!==pending.version){await chrome.storage.local.set({desktopUpdateError:'اپ به‌روز شد، اما افزونه از پوشهٔ نصب بارگذاری نشده؛ یک‌بار پوشهٔ ثابت نصب را Load unpacked کن.'});await chrome.storage.local.remove('desktopUpdatePending');return;}
    await chrome.storage.local.remove('desktopUpdatePending');await chrome.storage.local.set({desktopUpdateError:''});
    for(const snapshot of pending.tabs||[])try{const tab=await chrome.tabs.get(snapshot.id);if(tab.url===snapshot.url&&isRadarTabUrl(tab.url))await chrome.tabs.reload(tab.id);}catch{}
  }
  await ensurePairedToken();
  await connectBridge();
});});
chrome.storage?.onChanged?.addListener((changes,area)=>{
  if(area!=='local'||!changes.leadRadarToken)return;
  if(!changes.leadRadarToken.newValue&&bridgeWs){try{bridgeWs.close();}catch{}bridgeWs=null;stopBridgePing();}
});
if(typeof WebSocket==='function'){
  void chrome.alarms.get?.('bridge-keepalive').then(existing=>{if(!existing)void chrome.alarms.create('bridge-keepalive',{periodInMinutes:0.5});}).catch(()=>{void chrome.alarms.create('bridge-keepalive',{periodInMinutes:0.5});});
  void connectBridge();
}
chrome.notifications?.onClicked.addListener(id=>{if(id!=='radar-human-action')return;void (async()=>{
  const {lastContactAlert:alert}=await chrome.storage.local.get('lastContactAlert');if(!alert)return;
  const url=businessHosts[alert.source]?businessOfficial(alert.url,alert.source,true):official(alert.url,alert.source,'v');
  let tab;try{tab=await chrome.tabs.get(alert.tabId);}catch{}
  let matches=false;try{matches=Boolean(tab&&(businessHosts[alert.source]?businessOfficial(tab.url,alert.source,true):official(tab.url,alert.source,'v'))===url);}catch{}
  if(matches)await chrome.tabs.update(tab.id,{active:true});else await chrome.tabs.create({url,active:true});
})().catch(()=>{});});
