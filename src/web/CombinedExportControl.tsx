import {useEffect,useRef,useState} from 'react';
import {AlertTriangle,Check,Download,FileSpreadsheet,LoaderCircle,SlidersHorizontal} from 'lucide-react';

export default function CombinedExportControl(){
  const [busy,setBusy]=useState(false);const [message,setMessage]=useState('');const [failed,setFailed]=useState(false);const [includeCompanion,setIncludeCompanion]=useState(false);
  const optionsRef=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    const onPointer=(e:MouseEvent)=>{if(optionsRef.current?.open&&!optionsRef.current.contains(e.target as Node))optionsRef.current.open=false;};
    const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'&&optionsRef.current?.open)optionsRef.current.open=false;};
    document.addEventListener('mousedown',onPointer);document.addEventListener('keydown',onKey);
    return()=>{document.removeEventListener('mousedown',onPointer);document.removeEventListener('keydown',onKey);};
  },[]);
  async function download(){setBusy(true);setMessage('');try{
    setFailed(false);
    const response=await fetch(`/api/export/all.xlsx${includeCompanion?'?includeCompanion=1':''}`);
    if(!response.ok){const error=await response.json().catch(()=>({}));throw new Error(error.error||'دریافت خروجی کلی ممکن نشد.');}
    if(!response.headers.get('content-type')?.includes('spreadsheetml'))throw new Error('پاسخ، فایل اکسل معتبر نیست.');
    const blob=await response.blob();if(!blob.size)throw new Error('فایل خروجی خالی است؛ دانلود انجام نشد.');
    const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=includeCompanion?'lead-radar-all-local-banks.xlsx':'lead-radar-local-panel.xlsx';document.body.append(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),60000);
    setMessage(includeCompanion?'اکسل پنل و همراه محلی برای دانلود آماده شد.':'اکسل بانک‌های پنل محلی برای دانلود آماده شد.');
  }catch(error){setFailed(true);setMessage(error instanceof Error?error.message:'خروجی ساخته نشد.');}finally{setBusy(false);}}
  return <section className="panel combined-export compact-export" aria-label="خروجی یکپارچه محلی">
    <strong><FileSpreadsheet size={18}/> اکسل کلی</strong>
    <div className="export-dock-actions"><details ref={optionsRef} className="export-dock-options"><summary aria-label="تنظیم خروجی" title="تنظیم خروجی"><SlidersHorizontal size={17}/><span className="sr-only">تنظیم خروجی</span></summary><div><p>تمام بانک‌های پنل؛ بدون فیلتر. شمارهٔ ثبت‌نشده خالی می‌ماند.</p><label><input type="checkbox" checked={includeCompanion} disabled={busy} onChange={event=>setIncludeCompanion(event.target.checked)}/> بانک همراه هم اضافه شود</label><small>سرویس ۴۳۱۱ باید روشن باشد؛ خروجی ناقص ساخته نمی‌شود.</small></div></details>
    <button className="primary-button" title="دانلود اکسل تمام بانک‌های انتخاب‌شده" disabled={busy} onClick={()=>void download()}>{busy?<LoaderCircle className="spin" size={17}/>:<Download size={17}/>} {busy?'ساخت…':'دریافت'}</button></div>
    {message&&<p className={`export-feedback ${failed?'failed':''}`} role={failed?'alert':'status'}>{failed?<AlertTriangle size={15}/>:<Check size={15}/>} {message}</p>}
  </section>;
}
