(() => {
  if (globalThis.__leadRadarPanelBridge) return;
  globalThis.__leadRadarPanelBridge = true;
  const allowed=['status','configure','configure-rate-limit','rate-limit-status','reset-rate-limit','login','login-status','reveal-contact','capture-business','search','stop','resume','skip-current','focus','focus-contact','clear-contact-alert','options','update-check','update-apply','update-status'];
  window.addEventListener('message',async event=>{
    if(event.source!==window||event.origin!==location.origin||event.data?.type!=='lead-radar-command'||!allowed.includes(event.data.action))return;
    const {id,action,payload}=event.data;
    try{const response=await chrome.runtime.sendMessage({...payload,action});if(!response||typeof response!=='object'||!('result' in response||'error' in response))throw new Error('افزونه پاسخ معتبر نداد؛ Reload و تازه‌سازی پنل لازم است.');window.postMessage({type:'lead-radar-response',id,...response},location.origin);}
    catch(error){const message=/context invalidated|message channel closed|message port closed|Receiving end|Could not establish/i.test(error.message)?'ارتباط افزونه قطع شده؛ Reload افزونه و تازه‌سازی پنل لازم است. [EXTENSION_RELOAD]':error.message;window.postMessage({type:'lead-radar-response',id,error:message},location.origin);}
  });
})();
