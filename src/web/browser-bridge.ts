import { extensionMatchesPanel } from '../shared/browser-mode';
export async function browserCommand<T=unknown>(action:string,payload:Record<string,unknown>={}):Promise<T>{
  if(action==='search'&&['divar','sheypoor'].includes(String(payload.source))&&(String(payload.city||'').startsWith('city:')||Boolean(payload.district))){
    const installed=await browserCommand<{capabilities?:string[];version?:string}>('status');
    if(!installed.capabilities?.includes('location-filters'))throw new Error(`افزونهٔ ${installed.version||'قدیمی'} فیلتر مکان جدید را ندارد؛ ابتدا اپ و افزونه را با هم آپدیت کن. جست‌وجوی کل ایران جایگزین نشده است.`);
  }
  if(['login-status','reveal-contact','capture-business','focus-contact','clear-contact-alert'].includes(action)){
    const installed=await browserCommand<{capabilities?:string[];version?:string;connected?:boolean;endpoint?:string}>('status');
    const capability=action==='capture-business'?'business-capture':action;
    if(!installed.capabilities?.includes(capability))throw new Error(`افزونهٔ نصب‌شده ${installed.version||'قدیمی'} این فرمان را ندارد؛ آخرین بسته را از پنل نصب و Reload کن، سپس برگه‌های سایت و پنل را تازه کن.`);
    if(['reveal-contact','capture-business'].includes(action)&&!extensionMatchesPanel(installed,location.origin))throw new Error('افزونه باید به همین پنل لوکال متصل باشد؛ اتصال افزونه را تنظیم کن.');
  }
  return new Promise((resolve,reject)=>{
    const id=crypto.randomUUID();
    const timeout=action==='status'?1800:action==='update-apply'?360000:action==='reveal-contact'?120000:action==='capture-business'?60000:action==='login-status'?45000:30000;
    const timer=window.setTimeout(()=>{window.removeEventListener('message',receive);reject(new Error('این صفحه را در همان Chrome دارای افزونه باز کن؛ اگر افزونه نصب است، Reload کن و برگه‌ها را تازه کن.'));},timeout);
    function receive(event:MessageEvent){if(event.source!==window||event.origin!==location.origin||event.data?.type!=='lead-radar-response'||event.data.id!==id)return;window.clearTimeout(timer);window.removeEventListener('message',receive);if(event.data.error)reject(new Error(event.data.error));else resolve(event.data.result as T);}
    window.addEventListener('message',receive);window.postMessage({type:'lead-radar-command',id,action,payload},location.origin);
  });
}
