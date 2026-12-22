const LOCAL_API='http://127.0.0.1:4300';
const field=document.getElementById('token');const message=document.getElementById('message');
const localizeError=(err)=>{const msg=String(err?.message||'');if(/timed out|TimeoutError/i.test(msg||err?.name||''))return 'پاسخ از پنل محلی در زمان مقرر دریافت نشد؛ برنامه را بررسی کن.';if(/failed to fetch|networkerror/i.test(msg))return 'ارتباط با پنل محلی برقرار نشد؛ برنامه را باز کن و دوباره تلاش کن.';return msg||'سرور محلی را روشن و دوباره بررسی کن.';};
chrome.storage.local.get(['leadRadarToken','leadRadarEndpoint']).then(state=>{if(state.leadRadarEndpoint===LOCAL_API&&state.leadRadarToken)field.value=state.leadRadarToken;});
document.getElementById('save').addEventListener('click',async()=>{
  const token=field.value.trim();if(!/^[A-Za-z0-9_-]{43}$/.test(token)){message.textContent='کلید اتصال را از پنل محلی کپی کن.';return;}
  const button=document.getElementById('save');button.disabled=true;message.textContent='در حال بررسی پنل همین دستگاه…';
  try{
    const response=await fetch(LOCAL_API+'/api/extension/ping',{credentials:'omit',headers:{authorization:`Bearer ${token}`},signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw new Error('کلید پذیرفته نشد؛ در پنل محلی یک کلید تازه بساز.');
    const result=await chrome.runtime.sendMessage({action:'save-local-token',token});if(result?.error)throw new Error(result.error);
    message.textContent='اتصال محلی برقرار شد. پنل و صفحات سایت را تازه کن.';
  }catch(error){message.textContent=localizeError(error);}
  finally{button.disabled=false;}
});
document.getElementById('remove').addEventListener('click',async()=>{
  try{const state=await chrome.storage.local.get('captureJob');if(['running','paused'].includes(state.captureJob?.status)&&!state.captureJob?.destinationRetired){message.textContent='ابتدا صف فعال افزونه را متوقف کن، سپس کلید را حذف کن.';return;}}catch{}
  await chrome.storage.local.remove('leadRadarToken');field.value='';message.textContent='کلید از این مرورگر حذف شد. داده‌های بانک حذف نشدند.';
});
const notificationState=document.getElementById('notification-state');
document.getElementById('enable-notifications').addEventListener('click',async()=>{
  try{const granted=await chrome.permissions.request({permissions:['notifications']});await chrome.storage.local.set({manualNotifications:granted});notificationState.textContent=granted?'اعلان فعال شد؛ تست اعلان را بزن.':'اجازه داده نشد؛ هشدار داخل پنل باقی می‌ماند.';}catch{notificationState.textContent='فعال‌سازی اعلان ممکن نشد؛ اجازه‌های افزونه را بررسی کن.';}
});
document.getElementById('test-notification').addEventListener('click',async()=>{
  const btn=document.getElementById('test-notification');btn.disabled=true;
  try{const response=await chrome.runtime.sendMessage({action:'test-notification'});if(response?.error)throw new Error(response.error);if(response?.result?.sent!==true)throw new Error('ارسال اعلان تأیید نشد.');notificationState.textContent='اعلان آزمایشی ارسال شد. اگر دیده نمی‌شود، تنظیمات اعلان سیستم را بررسی کن.';}catch(error){notificationState.textContent=localizeError(error);}
  finally{btn.disabled=false;}
});
