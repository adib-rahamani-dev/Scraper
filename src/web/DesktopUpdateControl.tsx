import {useEffect,useState} from 'react';
import {RefreshCw,DownloadCloud} from 'lucide-react';
import {browserCommand} from './browser-bridge';
export default function DesktopUpdateControl(){
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[failed,setFailed]=useState(false);
  const [updating,setUpdating]=useState(false);
  useEffect(()=>{let current=true;const status=async()=>{try{const state=await browserCommand<{desktopUpdatePending?:unknown;desktopUpdateError?:string;state?:{status:string;message:string}}>('update-status');if(!current)return;setUpdating(Boolean(state.desktopUpdatePending));if(state.desktopUpdateError){setFailed(true);setMessage(state.desktopUpdateError);}else if(state.state?.status==='completed'){setFailed(false);setMessage(state.state.message);}}catch{/* A missing host is explained on an explicit update click. */}};void status();const timer=window.setInterval(()=>void status(),5000);return()=>{current=false;window.clearInterval(timer);};},[]);
  async function update(){setBusy(true);setMessage('بررسی نسخهٔ امضاشده…');setFailed(false);try{
    const next=await browserCommand<{available:boolean;version:string}>('update-check');
    if(!next.available){setMessage('برنامه و افزونه در آخرین نسخهٔ منتشرشده هستند.');return;}
    setMessage(`دریافت و اعتبارسنجی نسخهٔ ${next.version}؛ پنل و برگه‌های رادار پس از نصب تازه می‌شوند…`);
    const result=await browserCommand<{applying?:boolean}>('update-apply',{version:next.version,confirmed:true});
    setUpdating(result.applying===true);setMessage(result.applying?'بسته تأیید شد؛ اپ راه‌اندازی مجدد و افزونه خودکار بارگذاری می‌شود. این برگه را باز نگه دار.':'آخرین نسخه نصب است.');
  }catch(error){setFailed(true);setMessage(error instanceof Error?error.message:'بررسی آپدیت ممکن نشد.');}finally{setBusy(false);}}
  return <section className="desktop-update-control" aria-label="به‌روزرسانی یکپارچه"><button type="button" className="ghost-button" disabled={busy||updating} onClick={()=>void update()}>{busy||updating?<RefreshCw size={16} className="spin"/>:<DownloadCloud size={16}/>} {busy||updating?'در حال آپدیت…':'آپدیت اپ و افزونه'}</button><small>فقط بستهٔ امضاشده · نیازمند پایان صف‌ها · برگه‌های رادار تازه می‌شوند</small>{message&&<p className={failed?'login-error':''} role={failed?'alert':'status'}>{message}</p>}</section>;
}
