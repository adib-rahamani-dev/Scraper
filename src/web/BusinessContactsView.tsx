import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Clock, Copy, Download, ExternalLink, MapPin, Phone, RefreshCw, Search, Sparkles, Star, Store } from 'lucide-react';
import { browserCommand } from './browser-bridge';
import { apiFetch } from './api-client';
import { normalizeIranMobile, safeHttpUrl, safeTelHref } from './url-safety';
import type { Lead } from '../shared/types';
import { iranPhoneAreaInfo } from '../shared/iran-geography';
import './business-contacts.css';

type MapSource = 'google-maps' | 'neshan' | 'balad' | 'avval';
const providers: Array<{id:MapSource;label:string;hint:string;placeholder:string}> = [
  {id:'google-maps',label:'گوگل مپ',hint:'جست‌وجو در مرورگر + اسکن لیست؛ شماره، امتیاز و آدرس',placeholder:'https://www.google.com/maps/place/…'},
  {id:'neshan',label:'نشان',hint:'بازکردن نقشه؛ جست‌وجو و ثبت مکان یا لیست در نشان',placeholder:'https://neshan.org/maps/places/…'},
  {id:'balad',label:'بلد',hint:'بازکردن نقشه؛ جست‌وجو و ثبت صفحهٔ کسب‌وکار',placeholder:'https://balad.ir/p/…'},
  {id:'avval',label:'کتاب اول',hint:'بانک مشاغل و اصناف؛ استخراج مستقیم با افزونه',placeholder:'https://avval.ir/profile/…'},
];
async function request<T>(path:string,body?:unknown):Promise<T>{
  return await apiFetch<T>(path, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined });
}
export default function BusinessContactsView({initialSource='google-maps',initialTopic='',initialCity='',embedded=false}:{initialSource?:MapSource;initialTopic?:string;initialCity?:string;embedded?:boolean}={}){
  const [source,setSource]=useState<MapSource>(initialSource);const [topic,setTopic]=useState(initialTopic);const [city,setCity]=useState(initialCity);const [url,setUrl]=useState('');
  const [contacts,setContacts]=useState<Lead[]>([]);const [filter,setFilter]=useState('');const [sourceFilter,setSourceFilter]=useState('');const [busy,setBusy]=useState(false);const [loading,setLoading]=useState(true);const [error,setError]=useState('');const [notice,setNotice]=useState('');const [copied,setCopied]=useState<number|null>(null);
  const [placesConfigured,setPlacesConfigured]=useState(false);
  useEffect(()=>{if(copied===null)return;const timer=window.setTimeout(()=>setCopied(null),2000);return()=>window.clearTimeout(timer);},[copied]);
  useEffect(()=>{void request<{configured:boolean}>('/api/settings/google-places').then(res=>setPlacesConfigured(Boolean(res?.configured))).catch(()=>{});},[]);
  const query=useMemo(()=>new URLSearchParams({source:sourceFilter,search:filter}),[sourceFilter,filter]);
  const generation=useRef(0);
  useEffect(()=>setTopic(initialTopic),[initialTopic]);
  useEffect(()=>setCity(initialCity),[initialCity]);
  const [page,setPage]=useState(1);
  const pages=Math.max(1,Math.ceil(contacts.length/50));
  const currentPage=Math.min(page,pages);
  const pageContacts=contacts.slice((currentPage-1)*50,currentPage*50);
  useEffect(()=>setPage(1),[query]);
  const refresh=async()=>{const id=++generation.current;try{const rows=await request<Lead[]>(`/api/business-contacts?${query}`);if(id===generation.current){setContacts(rows);setError('');}}catch(error){if(id===generation.current)setError(error instanceof Error?error.message:'دریافت بانک ممکن نشد.');}finally{if(id===generation.current)setLoading(false);}};
  useEffect(()=>{setLoading(true);void refresh();const timer=window.setInterval(()=>void refresh(),8000);return()=>{generation.current++;window.clearInterval(timer);};},[query]);
  const perform=async(action:()=>Promise<void>)=>{setBusy(true);setError('');setNotice('');try{await action();}catch(error){setError(error instanceof Error?error.message:'عملیات انجام نشد.');}finally{setBusy(false);}};
  const search=async()=>{await browserCommand('search',{source,topic,city});setNotice(source==='google-maps'||source==='avval'?'جست‌وجو در Chrome باز شد؛ با افزونه روی صفحه، یک کسب‌وکار یا کل لیست نتایج را استخراج کن.':'نقشه در Chrome آماده شد؛ موضوع را در نقشه جست‌وجو کن و از کادر رادار ثبت کن.');};
  const placesSearch=async()=>{
    if(topic.trim().length<2)throw new Error('ابتدا موضوع کسب‌وکار را وارد کن.');
    const res=await request<{fetched:number;saved:number;duplicates:number;skippedNoPhone:number}>('/api/business-contacts/places-search',{query:topic,city,maxResults:20});
    setNotice(`Google Places API: از ${res.fetched.toLocaleString('fa-IR')} نتیجه، ${res.saved.toLocaleString('fa-IR')} کسب‌وکار تازه و ${res.duplicates.toLocaleString('fa-IR')} تکراری ثبت شد (${res.skippedNoPhone.toLocaleString('fa-IR')} بدون شماره).`);
    await refresh();
  };
  const capture=async(openPage=false)=>{const result=await browserCommand<{saved:boolean}>('capture-business',{source,url:openPage?'':url,confirmed:true});if(result?.saved!==true)throw new Error('ذخیرهٔ تماس تأیید نشد.');setNotice('شمارهٔ عمومی کسب‌وکار در بانک همین کامپیوتر ثبت شد.');await refresh();};
  const manual=async(event:React.FormEvent<HTMLFormElement>)=>{event.preventDefault();const form=event.currentTarget;const values=Object.fromEntries(new FormData(form));await perform(async()=>{await request('/api/business-contacts',{...values,source,url:values.url,contactSource:'visible-public-business',confirmed:true});form.reset();setNotice('تماس عمومی واردشده ذخیره شد؛ شماره و لینک تکراری ادغام می‌شوند.');await refresh();});};
  return <div className={`business-workspace${embedded?' embedded-business':''}`}>
    <section className="panel business-intro">{!embedded&&<><div className="business-eyebrow"><MapPin size={18}/> کسب‌وکارهای نقشه و اصناف · ذخیرهٔ محلی</div><h1>کسب‌وکار بعدی را دقیق پیدا کن.</h1><p>نام، شمارهٔ تماس، شهر خودکار، آدرس، امتیاز گوگل، ساعات کاری و وب‌سایت؛ با حذف هوشمند تکراری‌ها.</p><div className="business-providers">{providers.map(provider=><button type="button" key={provider.id} aria-pressed={source===provider.id} onClick={()=>{setSource(provider.id);setUrl('');}} disabled={busy}><Store size={18}/><strong>{provider.label}</strong><small>{provider.hint}</small></button>)}</div>
      <form className="business-search" onSubmit={event=>{event.preventDefault();void perform(search);}}><label>موضوع کسب‌وکار<input aria-label="موضوع کسب‌وکار" value={topic} minLength={2} required onChange={event=>setTopic(event.target.value)} placeholder="مثلاً تولیدی کیف یا لوازم تحریر"/></label><label>شهر<input aria-label="شهر کسب‌وکار" value={city} onChange={event=>setCity(event.target.value)} placeholder="مثلاً تهران"/></label><button className="primary-button" disabled={busy}><Search size={17}/> جست‌وجو در نقشه</button>{placesConfigured&&source==='google-maps'&&<button type="button" className="ghost-button" disabled={busy} onClick={()=>void perform(placesSearch)}><Sparkles size={16}/> استخراج مستقیم با Places API</button>}</form>
      </>}
      <div className="business-quick-capture"><span className="business-quick-icon"><MapPin size={23}/></span><div><h2>مکان را باز کردی؟</h2><p>اگر صفحهٔ یک کسب‌وکار در گوگل مپ، نشان، بلد یا کتاب اول باز است، با یک کلیک ثبت کن یا از کادر روی نقشه کل لیست را اسکن کن.</p></div><button type="button" className="primary-button" disabled={busy} onClick={()=>void perform(()=>capture(true))}><Phone size={17}/>{busy?'در حال بررسی…':'ثبت مکان باز در Chrome'}</button></div>
      <details className="business-link-details"><summary>ثبت با لینک مشخص</summary><form className="business-capture" onSubmit={event=>{event.preventDefault();void perform(capture);}}><label>لینک صفحهٔ کسب‌وکار انتخاب‌شده<input aria-label="لینک صفحهٔ کسب‌وکار" type="url" required value={url} onChange={event=>setUrl(event.target.value)} dir="ltr" placeholder={providers.find(provider=>provider.id===source)!.placeholder}/></label><button className="ghost-button" disabled={busy||!url}>ثبت همین مکان</button></form></details><small>در کادر رادار روی نقشه می‌توانی «ثبت خودکار مکان انتخاب‌شده» یا «اسکن و ثبت لیست نتایج باز» را با ریت‌لیمیت دلخواه فعال کنی.</small>
      {error&&<p className="business-notice error" role="alert">{error}</p>}{notice&&<p className="business-notice" role="status">{notice}</p>}
    </section>
    <details className="panel business-manual"><summary>ثبت اطلاعات عمومی که در سایت می‌بینم</summary><form onSubmit={event=>void manual(event)}><p>فقط شمارهٔ عمومی همان کسب‌وکار را وارد کن؛ لینک دقیق منبع همراه اطلاعات ذخیره می‌شود.</p><div><label>نام کسب‌وکار<input name="title" minLength={2} required/></label><label>شمارهٔ عمومی<input name="phone" type="tel" dir="ltr" required/></label><label>لینک مکان<input name="url" type="url" dir="ltr" required placeholder={providers.find(provider=>provider.id===source)!.placeholder}/></label><label>شهر<input name="city"/></label><label>دسته‌بندی<input name="category" placeholder="مثلاً تولیدی کیف"/></label><label>وب‌سایت<input name="website" type="url" dir="ltr"/></label><label className="wide">آدرس<input name="address"/></label><label className="wide">توضیحات<textarea name="description" rows={2}/></label></div><button className="primary-button" disabled={busy}>این تماس عمومیِ کسب‌وکار است؛ ذخیره کن</button></form></details>
    <section className="panel business-bank"><div className="business-bank-head"><div><h2>بانک تماس‌های نقشه و اصناف</h2><small>{contacts.length.toLocaleString('fa-IR')} تماس در این فیلتر · همهٔ رکوردها شماره دارند</small></div><div className="page-actions"><button className="ghost-button" disabled={busy} onClick={()=>void refresh()}><RefreshCw size={16}/> تازه‌سازی</button><a className="primary-button" href={`/api/business-contacts/export.xlsx?${query}`}><Download size={16}/> اکسل همین فیلتر</a></div></div><div className="business-filters"><input aria-label="فیلتر تماس‌های نقشه" value={filter} onChange={event=>setFilter(event.target.value)} placeholder="نام، شماره، دسته‌بندی یا آدرس…"/><select aria-label="منبع تماس نقشه" value={sourceFilter} onChange={event=>setSourceFilter(event.target.value)}><option value="">همهٔ نقشه‌ها و اصناف</option>{providers.map(provider=><option key={provider.id} value={provider.id}>{provider.label}</option>)}</select></div>
    {loading?<p role="status">در حال دریافت بانک…</p>:!contacts.length?<div className="business-empty"><MapPin size={32}/><h3>هنوز تماسی در این فیلتر نیست</h3><p>یک کسب‌وکار واقعی را در نقشه یا کتاب اول انتخاب کن و شمارهٔ عمومی آن را ثبت کن؛ دادهٔ نمونه به بانک اضافه نمی‌شود.</p></div>:<><div className="business-contact-list">{pageContacts.map(contact=>{
      const phoneMeta = iranPhoneAreaInfo(contact.phone);
      const mobile = normalizeIranMobile(contact.phone);
      const telHref = safeTelHref(contact.phone);
      const siteHref = safeHttpUrl(contact.website);
      const srcHref = safeHttpUrl(contact.url);
      return <article key={contact.id}><div><div className="business-card-badges"><span>{providers.find(provider=>provider.id===contact.source)?.label||contact.source} · {contact.category||'دسته‌بندی ثبت نشده'}</span><em className={`phone-type-tag ${phoneMeta.type}`}>{phoneMeta.label}</em>{contact.rating && contact.rating !== '0' && <em className="rating-tag"><Star size={12}/> {contact.rating}{contact.reviewCount?` (${contact.reviewCount.toLocaleString('fa-IR')})`:''}</em>}</div><h3>{contact.title}</h3><p><MapPin size={14}/>{[contact.city,contact.address].filter(Boolean).join(' · ')||'آدرس ثبت نشده'}</p>{contact.openingHours&&<p className="business-hours-line"><Clock size={13}/> {contact.openingHours}</p>}{siteHref&&<a href={siteHref} target="_blank" rel="noopener noreferrer">وب‌سایت <ExternalLink size={13}/></a>}<small>ثبت: {Number.isFinite(new Date(contact.discoveredAt).getTime())?new Date(contact.discoveredAt).toLocaleDateString('fa-IR'):'—'} · {contact.provenance?.length||1} منبع ثبت‌شده</small><div className="business-evidence">{contact.provenance?.map((evidence,idx)=>{const evUrl=safeHttpUrl(evidence.url);return evUrl?<a key={`${evidence.source}-${evUrl}-${idx}`} href={evUrl} target="_blank" rel="noopener noreferrer">{providers.find(provider=>provider.id===evidence.source)?.label||evidence.source} <ExternalLink size={12}/></a>:null;})}</div></div><div className="business-contact-actions">{telHref?<a href={telHref} dir="ltr" className="business-phone">{contact.phone}</a>:<span dir="ltr" className="business-phone">{contact.phone}</span>}<button className="ghost-button" aria-label={`کپی شماره ${contact.title}`} onClick={()=>void navigator.clipboard.writeText(contact.phone).then(()=>setCopied(contact.id)).catch(()=>setError('کپی ممکن نشد؛ شماره را انتخاب و کپی کن.'))}>{copied===contact.id?<Check size={15}/>:<Copy size={15}/>} کپی شماره</button>{mobile&&<a href={`https://wa.me/98${mobile.slice(1)}`} target="_blank" rel="noopener noreferrer" className="ghost-button whatsapp-link" title="پیام در واتساپ">واتساپ <ExternalLink size={12}/></a>}{srcHref&&<a href={srcHref} target="_blank" rel="noopener noreferrer">منبع اصلی <ExternalLink size={13}/></a>}</div></article>;
    })}</div>{contacts.length>50&&<div className="bank-pagination"><span>صفحهٔ {currentPage.toLocaleString('fa-IR')} از {pages.toLocaleString('fa-IR')} · اکسل شامل همهٔ نتایج این فیلتر است</span><div><button className="ghost-button" disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>قبلی</button><button className="ghost-button" disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)}>بعدی</button></div></div>}</>}
    </section>
  </div>;
}
