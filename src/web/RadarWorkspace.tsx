import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Play, Radar, Phone, Square, Activity, CircleCheck, TriangleAlert, Search, MapPin, Globe2, Store, Map, SlidersHorizontal, LogIn, Puzzle, Trash2, CircleHelp, X, ExternalLink, Monitor, BookOpen, Sparkles, Gauge } from 'lucide-react';
import CloudCaptureView from './CloudCaptureView';
import DataResetControls from './DataResetControls';
import CaptureAlerts from './CaptureAlerts';
import BusinessContactsView from './BusinessContactsView';
import type { PausedCaptureRun } from '../shared/capture-alerts';
import { browserCommand } from './browser-bridge';
import { extensionMatchesPanel, usesCompanion, type BrowserMode } from '../shared/browser-mode';
import type { Lead, RateLimitConfig, SourceCatalogItem } from '../shared/types';
import { sourceCapabilities } from './source-capabilities';
import { safeHttpUrl, safeTelHref } from './url-safety';
import './radar-workspace.css';
import LocationFilters from './LocationFilters';
import {resolveIranLocation} from '../shared/iran-geography';

const QUICK_TOPICS = ['کابینت و دکوراسیون', 'تجهیزات پزشکی', 'لوازم التحریر', 'کلینیک زیبایی', 'تعمیرگاه خودرو', 'لوازم خانگی', 'طراحی سایت'];
const RECENT_KEY = 'lead_radar_recent_searches';
type SavedSearch = { topic: string; city: string; cityLabel: string; source: string };
function loadSavedSearches(): SavedSearch[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
  } catch { return []; }
}

type Runtime={local:boolean};
type Run=PausedCaptureRun;
async function api<T=unknown>(path:string,body?:unknown):Promise<T>{
  const res=await fetch(path,{method:body?'POST':'GET',headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
  const data=await res.json();if(!res.ok)throw new Error(data.error||'ارتباط ممکن نشد.');return data as T;
}
export default function RadarWorkspace({onPublicSearch,onChanged,publicLeads,campaignId}:{onPublicSearch:(topic:string,city:string)=>Promise<void>;onChanged:()=>void;publicLeads:Lead[];campaignId:number|null}){
  const [hostRuntime,setHostRuntime]=useState<Runtime|null>(null);
  const [browserMode,setBrowserMode]=useState<BrowserMode>('extension');
  const runtime=useMemo(()=>hostRuntime?{local:usesCompanion(hostRuntime.local,browserMode)}:null,[hostRuntime,browserMode]);
  const [connected,setConnected]=useState(false);
  const [topic,setTopic]=useState('');const [city,setCity]=useState('iran');
  const [district,setDistrict]=useState('');
  const [source,setSource]=useState('divar');const [url,setUrl]=useState('');
  const [limit,setLimit]=useState(20);const [phone,setPhone]=useState('');
  const [rateLimit,setRateLimit]=useState<RateLimitConfig|null>(null);
  const [busy,setBusy]=useState(false);const [message,setMessage]=useState('');
  const [recentSearches, setRecentSearches] = useState<SavedSearch[]>(() => loadSavedSearches());
  const saveRecentSearch = (entry: SavedSearch) => {
    try {
      const next = [entry, ...recentSearches.filter(r => !(r.topic === entry.topic && r.source === entry.source && r.city === entry.city))].slice(0, 6);
      setRecentSearches(next);
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch { /* ignore */ }
  };
  const [activeTool,setActiveTool]=useState<'settings'|'login'|'extension'|'sources'|'cleanup'|'help'|null>(null);
  const toolDialog=useRef<HTMLDialogElement|HTMLDivElement>(null);
  useEffect(()=>{if(!activeTool)return;const previous=document.activeElement as HTMLElement|null;toolDialog.current?.querySelector<HTMLButtonElement>('button')?.focus();const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')setActiveTool(null);if(event.key==='Tab'){const items=Array.from(toolDialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],summary,[tabindex="0"]')||[]).filter(item=>item.getClientRects().length);const first=items[0],last=items.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}};document.addEventListener('keydown',escape);return()=>{document.removeEventListener('keydown',escape);previous?.focus();};},[activeTool]);
  const [progress,setProgress]=useState('');const [version,setVersion]=useState(0);
  const [searchError,setSearchError]=useState('');
  const [includePublic,setIncludePublic]=useState(true);const [publicVisible,setPublicVisible]=useState(false);
  const [runs,setRuns]=useState<Run[]>([]);
  const [resultView,setResultView]=useState('all');
  const [extensionVersion,setExtensionVersion]=useState('');
  const [lastSync,setLastSync]=useState<string>('');
  const [loginStatus,setLoginStatus]=useState<Array<{source:string;state:string;message:string}>>([]);
  const [installedVersion,setInstalledVersion]=useState('');
  const [sessionContext,setSessionContext]=useState('');
  const [companionCount,setCompanionCount]=useState(0);
  const [catalog,setCatalog]=useState<SourceCatalogItem[]>([]);
  const [contactAlert,setContactAlert]=useState<{source:string;message:string;url:string;pausedAt:string}|null>(null);
  const mapSource=['google-maps','neshan','balad','avval'].includes(source);
  const capability=sourceCapabilities[source]!;
  const contactAlertRun:Run|null=contactAlert?{id:`contact:${contactAlert.source}`,kind:'contact',status:'paused',source:contactAlert.source,message:contactAlert.message,url:contactAlert.url,pausedAt:contactAlert.pausedAt,resumable:true}:null;
  const checkLogin=async(useExtension=false)=>{
    setSessionContext(runtime?.local&&!useExtension?'مرورگر همراه محلی':'مرورگر شخصیِ دارای افزونه');
    if(runtime?.local&&!useExtension){const results=await Promise.allSettled(['divar','sheypoor'].map(site=>api<{source:string;state:string;message:string}>(`/api/companion/browser/${site}/login-status`,{})));setLoginStatus(results.map((result,index)=>result.status==='fulfilled'?result.value:{source:['divar','sheypoor'][index]!,state:'unknown',message:String(result.reason?.message||'بررسی ورود ممکن نشد')}));}
    else {const result=await browserCommand<{sites:Array<{source:string;state:string;message:string}>;version:string}>('login-status');setLoginStatus(result.sites);setInstalledVersion(result.version);}
  };
  const latestRuns=['divar','sheypoor'].map(site=>runs.find(run=>run.source===site)).filter(Boolean) as Run[];
  const activeRuns=latestRuns.filter(run=>run.status==='running');
  const pausedRuns=latestRuns.filter(run=>run.status==='paused');
  const visibleSources=source==='all'?['divar','sheypoor']:[source];
  const publicContacts=publicLeads.filter(lead=>Boolean(lead.phone?.trim()));
  const cityLabel=resolveIranLocation(city).label;
  useEffect(()=>{void api<Runtime>('/api/runtime').then(setHostRuntime).catch(error=>setMessage(error.message));},[]);
  useEffect(()=>{void api<SourceCatalogItem[]>('/api/sources').then(setCatalog).catch(()=>{});},[]);
  useEffect(()=>{void api<RateLimitConfig>('/api/settings/rate-limit').then(cfg=>{setRateLimit(cfg);if(cfg.maxBrowserAds)setLimit(prev=>prev===20?cfg.maxBrowserAds:Math.min(prev,cfg.maxBrowserAds));}).catch(()=>{});},[]);
  useEffect(()=>{if(hostRuntime?.local)void api<{count:number}>('/api/companion/state').then(state=>setCompanionCount(state.count)).catch(()=>{});},[hostRuntime]);
  useEffect(()=>{setConnected(false);setRuns([]);setContactAlert(null);setProgress('در حال بررسی اتصال…');setLoginStatus([]);setSessionContext('');setInstalledVersion('');if(!runtime?.local)setSource(value=>value==='all'?'divar':value);},[runtime]);
  useEffect(()=>{void fetch('/lead-radar-extension.json',{cache:'no-store'}).then(response=>response.json()).then(value=>{if(/^\d+(?:\.\d+){1,3}$/.test(value.version))setExtensionVersion(value.version);}).catch(()=>{});},[]);
  useEffect(()=>{
    if(!runtime)return;let alive=true;
    const refresh=async()=>{
      try{
        if(runtime.local){
          await api('/api/companion/state');const history=await api<Run[]>('/api/companion/capture-runs');
          if(alive){setConnected(true);setLastSync(new Date().toLocaleTimeString('fa-IR'));setRuns(history);const latest=['divar','sheypoor'].map(site=>history.find(run=>run.source===site)).filter(Boolean) as Run[];setProgress(latest.map(run=>`${run.source==='divar'?'دیوار':'شیپور'}: ${run.message}`).join(' · ')||'آمادهٔ جست‌وجو');}
        }else{
          const state=await browserCommand<{connected:boolean;endpoint?:string;version?:string;job?:Run;lastContactAlert?:{source:string;message:string;url:string;pausedAt:string;kind?:string}|null;configurationNotice?:string;searchError?:string}>('status');
          const matches=extensionMatchesPanel(state,location.origin);
          if(alive)setSearchError(matches?state.searchError||'':'');
          if(alive){setConnected(matches);setInstalledVersion(state.version||'');setLastSync(new Date().toLocaleTimeString('fa-IR'));setRuns(matches&&state.job?[state.job]:[]);setContactAlert(matches&&state.lastContactAlert?.kind!=='queue'&&state.lastContactAlert&&!(state.job?.status==='paused'&&state.job.source===state.lastContactAlert.source)?state.lastContactAlert:null);setProgress(!matches?state.configurationNotice||'افزونه به این پنل متصل نیست؛ اتصال را در پایین صفحه تنظیم کن.':state.job?.message||'آمادهٔ جست‌وجو در Chrome فعلی');}
        }
      }catch{if(alive){setConnected(false);const isDesktop=typeof window!=='undefined'&&window.__LEAD_RADAR_DESKTOP__===true;setProgress(runtime.local?'همراه محلی در دسترس نیست.':isDesktop?'در انتظار اتصال زندهٔ افزونهٔ Chrome به اپ ویندوز؛ Chrome دارای افزونه را باز کن.':'این صفحه را در همان Chrome دارای افزونه باز کن؛ مرورگر جدا خودکار باز نمی‌شود.');}}
    };
    void refresh();const timer=window.setInterval(()=>void refresh(),5000);
    return()=>{alive=false;window.clearInterval(timer);};
  },[runtime]);
  const perform=async(fn:()=>Promise<void>)=>{
    setBusy(true);setMessage('');try{await fn();}catch(error){setMessage(error instanceof Error?error.message:'درخواست انجام نشد.');}finally{setBusy(false);}
  };
  const startSite=async(site:string)=>{
    if(!runtime)throw new Error('در حال آماده‌سازی پنل');
    if(['google-maps','neshan','balad','avval'].includes(site)){await browserCommand('search',{source:site,topic,city:city==='iran'?'':cityLabel});setVersion(v=>v+1);return;}
    if(runtime.local){
      const result=await api<{url:string;tabs:Array<{index:number;url:string}>}>(`/api/companion/browser/${site}/${url&&source!=='all'?'navigate':'search'}`,url&&source!=='all'?{url}:{topic,city,district:site==='divar'?district:''});
      const index=result.tabs.find(tab=>tab.url===result.url)?.index;
      if(index===undefined)throw new Error('برگهٔ جست‌وجو پیدا نشد.');
      await api(`/api/companion/browser/${site}/extract`,{tabIndex:index,limit});
    }else {const state=await browserCommand<{connected:boolean;endpoint?:string}>('status');if(!extensionMatchesPanel(state,location.origin))throw new Error('افزونه باید به همین پنل متصل باشد؛ بخش اتصال افزونه را باز کن.');await browserCommand('search',{source:site,topic,city,url,limit,district:site==='divar'?district:''});}
    setVersion(v=>v+1);
  };
  const launch=async()=>{
    if (topic.trim().length >= 2) saveRecentSearch({ topic: topic.trim(), city, cityLabel, source });
    const tasks:Array<{label:string;run:()=>Promise<void>}>=[];
    if(source!=='public')for(const site of source==='all'?['divar','sheypoor']:[source])tasks.push({label:catalog.find(item=>item.id===site)?.label||site,run:()=>startSite(site)});
    const usePublic=source==='public'||includePublic;setPublicVisible(usePublic);
    if(usePublic)tasks.push({label:'منابع عمومی',run:()=>onPublicSearch(topic,cityLabel)});
    setMessage('در حال شروع منابع مستقل؛ هر منبع وضعیت و خروجی جدا دارد.');
    const results=await Promise.allSettled(tasks.map(task=>task.run()));
    setMessage(results.map((result,index)=>`${tasks[index]!.label}: ${result.status==='fulfilled'?'درخواست اجرا پذیرفته شد':result.reason instanceof Error?result.reason.message:'شروع ناموفق'}`).join(' · '));
  };
  const login=async()=>{
    if(!runtime)throw new Error('پنل هنوز آماده نیست.');
    if(runtime.local){
      const results=await Promise.allSettled(['divar','sheypoor'].map(site=>api(`/api/companion/browser/${site}/login`,{phone})));
      const errors=results.filter(r=>r.status==='rejected') as PromiseRejectedResult[];
      if(errors.length)throw new Error(errors.map(r=>r.reason.message).join(' · '));
    }else await browserCommand('login',{source:'both',phone});
    setPhone('');setMessage('فرم ورود سایت‌ها آماده می‌شود؛ کد پیامکی را در همان برگه وارد کن.');
  };
  const stop=async()=>{
    const errors:string[]=[];
    if(source==='public'||includePublic){
      try{const history=await api<Array<{id:number;status:string}>>('/api/runs');for(const run of history.filter(r=>['running','queued'].includes(r.status)))await api(`/api/runs/${run.id}/cancel`,{});onChanged();}catch(error){errors.push(String(error));}
    }
    if(source!=='public'){
      try{if(runtime?.local){const history=await api<Run[]>('/api/companion/capture-runs');for(const run of history.filter(r=>['running','paused'].includes(r.status)))await api(`/api/companion/capture-runs/${run.id}/cancel`,{});}else await browserCommand('stop');}catch(error){errors.push(String(error));}
    }
    setMessage(errors.length?errors.join(' · '):'درخواست توقف تمام منابع ارسال شد.');
  };
  const sourceOptions=[
    {id:'divar',label:'دیوار',Icon:Store},
    {id:'sheypoor',label:'شیپور',Icon:Store},
    {id:'google-maps',label:'گوگل مپ',Icon:Map},
    {id:'neshan',label:'نشان',Icon:MapPin},
    {id:'balad',label:'بلد',Icon:MapPin},
    {id:'avval',label:'کتاب اول',Icon:BookOpen},
    {id:'public',label:'سایت‌های عمومی',Icon:Globe2},
    ...(runtime?.local?[{id:'all',label:'دیوار + شیپور',Icon:Monitor}]:[]),
  ];
  const toolOptions=[{id:'settings' as const,label:'تنظیمات',Icon:SlidersHorizontal},{id:'login' as const,label:'ورود سایت‌ها',Icon:LogIn},{id:'extension' as const,label:'افزونه',Icon:Puzzle},{id:'sources' as const,label:'منابع',Icon:Globe2},{id:'cleanup' as const,label:'پاک‌سازی',Icon:Trash2},{id:'help' as const,label:'راهنما',Icon:CircleHelp}];
  const safeRateLimit = rateLimit && typeof rateLimit === 'object' && !Array.isArray(rateLimit) && typeof rateLimit.browserIntervalMs === 'number' && typeof rateLimit.hourlyBrowserLimit === 'number' ? rateLimit : null;
  const maxAdsCap=safeRateLimit?.maxBrowserAds??100;
  const intervalLabel=`${Math.round((safeRateLimit?.browserIntervalMs??10000)/1000).toLocaleString('fa-IR')} ثانیه`;
  const quotaLabel=`${(safeRateLimit?.hourlyBrowserLimit??60).toLocaleString('fa-IR')} در ساعت`;
  return <div className="radar-workspace icon-workspace">
    <section className="radar-hero search-studio">
      <header className="studio-heading"><div><span className="studio-logo"><Radar size={25}/></span><div className="studio-title"><span>رادار لید · فضای کار محلی</span><h1>چی پیدا کنیم؟</h1></div></div><div className="studio-badges"><span className="rate-chip" title="ریت‌لیمیت فعال"><Gauge size={13}/> فاصله {intervalLabel} · {quotaLabel}</span><span className={`connection-chip ${connected?'connected':''}`} title={connected&&lastSync?`آخرین اتصال ${lastSync}`:progress}><i/>{connected?'متصل':'اتصال لازم'}</span></div></header>
      {!connected&&runtime&&!runtime.local&&<div className="studio-connection-help" role="status"><Puzzle size={18}/><span>{typeof window!=='undefined'&&window.__LEAD_RADAR_DESKTOP__?'افزونهٔ Chrome هنوز به اپ ویندوز متصل نشده است.':'جست‌وجوی مرورگر به افزونهٔ متصل نیاز دارد.'}</span><button type="button" className="ghost-button" onClick={()=>setActiveTool('extension')}>راهنمای اتصال</button>{typeof window!=='undefined'&&window.__LEAD_RADAR_DESKTOP__&&<button type="button" className="ghost-button" onClick={()=>{void fetch('/api/desktop/open-chrome',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url:'chrome://extensions/'})}).catch(()=>{});}}>بازکردن Chrome</button>}</div>}
      <form className="studio-search" onSubmit={event=>{event.preventDefault();void perform(launch);}}>
        <div className="studio-query"><Search size={22}/><input aria-label="موضوع" value={topic} onChange={event=>setTopic(event.target.value)} required minLength={2} placeholder="مثلاً کیف مدرسه…" autoComplete="off"/><button type="submit" className="primary-button" disabled={busy||!runtime}><Play size={18}/>{busy?'شروع…':'جست‌وجو'}</button></div>
        <div className="quick-topic-chips" aria-label="پیشنهاد موضوع">{QUICK_TOPICS.map(item=><button key={item} type="button" className="quick-chip" onClick={()=>setTopic(item)}><Sparkles size={12}/> {item}</button>)}</div>
        {recentSearches.length>0&&<div className="recent-searches-strip" aria-label="جست‌وجوهای اخیر"><span>اخیر:</span>{recentSearches.map((r,idx)=><button key={`${r.topic}-${r.source}-${idx}`} type="button" className="recent-search-pill" onClick={()=>{setTopic(r.topic);setCity(r.city||'iran');setSource(r.source||'divar');setUrl('');}}>{r.topic} <small>{r.cityLabel} · {sourceOptions.find(s=>s.id===r.source)?.label||r.source}</small></button>)}</div>}
        <div className="studio-search-options"><LocationFilters city={city} onCityChange={value=>{setCity(value);setUrl('');}} district={district} onDistrictChange={value=>{setDistrict(value);setUrl('');}} allowDistrict={source==='divar'||source==='all'} disabled={busy}/></div>
        <div className="source-picker" role="group" aria-label="منبع جست‌وجو">{sourceOptions.map(({id,label,Icon})=><button type="button" key={id} aria-pressed={source===id} onClick={()=>{setSource(id);setUrl('');}} disabled={busy}><Icon size={21}/><span>{label}</span><small>{sourceCapabilities[id]?.badge}</small>{source===id&&<CircleCheck size={13} className="source-selected"/>}</button>)}</div>
        <div className="source-capability" role="note"><span className="capability-icon">{mapSource?<MapPin size={20}/>:source==='public'?<Globe2 size={20}/>:<Activity size={20}/>}</span><div><strong>{capability.title}</strong><p>{capability.detail}</p></div><span className="capability-badge">{capability.badge}</span></div>
      </form>
      <footer className="studio-footer"><div className="studio-counters"><span title="صف‌های در حال اجرا"><Activity size={15}/><b>{activeRuns.length.toLocaleString('fa-IR')}</b> فعال</span><span className={pausedRuns.length?'needs-action':''} title="صف‌های منتظر اقدام"><TriangleAlert size={15}/><b>{pausedRuns.length.toLocaleString('fa-IR')}</b> منتظر</span><span title="آگهی‌های بررسی‌شده در آخرین صف‌ها"><CircleCheck size={15}/><b>{latestRuns.reduce((sum,run)=>sum+(Number(run.processed)||0),0).toLocaleString('fa-IR')}</b> بررسی</span></div><button className="tool-icon stop-tool" type="button" title="توقف همه" aria-label="توقف همه" onClick={()=>void stop()}><Square size={17}/></button></footer>
      <nav className="studio-tools" aria-label="ابزارهای رادار">{toolOptions.map(({id,label,Icon})=><button type="button" key={id} className="tool-icon" title={label} aria-label={label} aria-haspopup="dialog" aria-expanded={activeTool===id} onClick={()=>setActiveTool(id)}><Icon size={18}/><span>{label}</span></button>)}</nav>
      {message&&<p className="radar-message" role="status">{message}</p>}
      {searchError&&<p className="radar-message" role="alert"><TriangleAlert size={17}/> {searchError}</p>}
      {(activeRuns.length>0||pausedRuns.length>0)&&<p className="studio-status" role="status">{progress}</p>}
      <CaptureAlerts runs={contactAlertRun?[...runs,contactAlertRun]:runs} busy={busy} onFocus={run=>void perform(async()=>{if(run.kind==='contact')await browserCommand('focus-contact');else if(runtime?.local)await api(`/api/companion/capture-runs/${run.id}/focus`,{});else await browserCommand('focus');})} onResume={run=>void perform(async()=>{if(run.kind==='contact'){await browserCommand('focus-contact');await browserCommand('clear-contact-alert',{source:run.source,url:run.url});setContactAlert(null);setMessage('پس از حل چالش، ثبت تماس همان آگهی را دوباره بزن.');return;}if(runtime?.local)await api(`/api/companion/capture-runs/${run.id}/resume`,{});else await browserCommand('resume');setMessage('ادامهٔ صف درخواست شد.');})}/>
    </section>
    {activeTool&&<div className="studio-dialog-backdrop" onClick={()=>setActiveTool(null)}><div className="studio-dialog" ref={toolDialog as React.RefObject<HTMLDivElement>} role="dialog" aria-modal="true" aria-labelledby="studio-dialog-title" onClick={event=>event.stopPropagation()}><header><h2 id="studio-dialog-title">{toolOptions.find(tool=>tool.id===activeTool)?.label}</h2><button className="tool-icon" type="button" aria-label="بستن" title="بستن" onClick={()=>setActiveTool(null)}><X size={20}/></button></header>
      {message&&<p className="radar-message" role="status">{message}</p>}
      {activeTool==='settings'&&<div className="studio-settings">
        {hostRuntime?.local&&<label><Monitor size={17}/> مرورگر<select aria-label="مرورگر اجرا" value={browserMode} disabled={busy||activeRuns.length>0||pausedRuns.length>0} onChange={event=>{setBrowserMode(event.target.value as BrowserMode);setMessage('مرورگر تغییر کرد؛ بانک قبلی محفوظ است.');}}><option value="extension">Chrome خودم + افزونه</option><option value="companion">مرورگر همراه · بانک جدا</option></select></label>}
        <label>تعداد آگهی<input aria-label="تعداد آگهی در هر سایت" type="number" min={1} max={maxAdsCap} value={limit} onChange={event=>setLimit(Number(event.target.value))}/></label>
        {source!=='all'&&<label>لینک جست‌وجوی فیلترشده<input aria-label="لینک جست‌وجوی فیلترشده" type="url" dir="ltr" value={url} onChange={event=>setUrl(event.target.value)} placeholder="https://divar.ir/s/…"/></label>}
        {source!=='public'&&<label className="phone-only-control"><input type="checkbox" checked={includePublic} disabled={busy} onChange={event=>setIncludePublic(event.target.checked)}/> منابع عمومی هم اجرا شوند</label>}
        <small>{runtime?.local?`سقف فعلی: ${maxAdsCap.toLocaleString('fa-IR')} آگهی؛ فاصلهٔ ${intervalLabel}.`:`افزونه: حداکثر ${quotaLabel} برای هر سایت؛ فاصلهٔ ${intervalLabel}.`} قابل تغییر در «کنترل ریت‌لیمیت».</small>
      </div>}
      {activeTool==='login'&&<div className="studio-settings"><button className="ghost-button" disabled={busy||!runtime} onClick={()=>void perform(()=>checkLogin())}><CircleCheck size={17}/> بررسی ورود</button>{runtime?.local&&<button className="ghost-button" disabled={busy} onClick={()=>void perform(()=>checkLogin(true))}>بررسی افزونهٔ Chrome</button>}{sessionContext&&<small>{sessionContext}</small>}{installedVersion&&<small>افزونهٔ نصب‌شده: {installedVersion}</small>}{loginStatus.map(site=><p className="radar-message" key={site.source} role="status">{site.source==='divar'?'دیوار':'شیپور'}: {site.message}</p>)}<form onSubmit={event=>{event.preventDefault();void perform(login);}}><label>شمارهٔ همراه خودت<input type="tel" inputMode="tel" dir="ltr" value={phone} onChange={event=>setPhone(event.target.value)} required autoComplete="tel" placeholder="0912…"/></label><button className="primary-button" disabled={busy||!runtime}><LogIn size={17}/> آماده‌کردن ورود</button><small>کد پیامکی فقط در سایت اصلی.</small></form></div>}
      {activeTool==='extension'&&<div className="studio-settings"><div className="extension-symbol"><Puzzle size={36}/></div><h3>افزونهٔ رادار {extensionVersion}</h3>{installedVersion&&<p>نسخهٔ فعال در این مرورگر: <b dir="ltr">{installedVersion}</b>{extensionVersion&&installedVersion!==extensionVersion?' · نسخهٔ نصب‌شده با بستهٔ جدید متفاوت است.':''}</p>}<a className="primary-button" href="/lead-radar-extension.zip" download><Download size={17}/> دریافت افزونهٔ جدید</a><ol className="connection-steps"><li>ZIP را در پوشهٔ افزونهٔ نصب‌شده جایگزین کن.</li><li>در <b dir="ltr">chrome://extensions</b> روی Reload بزن.</li><li>پنل و برگه‌های سایت را در همان Chrome تازه کن.</li><li>در «بانک آگهی‌ها»، اتصال را برقرار کن.</li></ol><small>با کلیک روی دکمهٔ قرمز سایت، فقط شماره در سایت نمایش داده می‌شود. ثبت در بانک با «ثبت تماس» رادار انجام می‌شود؛ ذخیرهٔ موفق باید صریحاً تأیید شود.</small></div>}
      {activeTool==='sources'&&<div className="radar-source-grid">{catalog.map(item=>{const href=safeHttpUrl(item.homepage);return href?<a key={item.id} href={href} target="_blank" rel="noopener noreferrer"><strong><Globe2 size={16}/>{item.label}<ExternalLink size={12}/></strong><span>{item.capabilityLabel}</span></a>:<div key={item.id}><strong><Globe2 size={16}/>{item.label}</strong><span>{item.capabilityLabel}</span></div>;})}</div>}
      {activeTool==='cleanup'&&runtime&&<DataResetControls localMode={runtime.local} onChanged={()=>{setVersion(v=>v+1);onChanged();}}/>}
      {activeTool==='help'&&<div className="studio-settings studio-help"><p><Search size={20}/><span>موضوع و شهر را انتخاب کن.</span></p><p><Store size={20}/><span>منبع را بزن و جست‌وجو را شروع کن.</span></p><p><Phone size={20}/><span>تماسِ آگهی انتخاب‌شده را از کارت آن ثبت کن.</span></p><p><Download size={20}/><span>اکسل را از نوار بالای صفحه بگیر.</span></p><small>جزئیات آگهی با شمارهٔ ثبت‌شده متفاوت است. کپچا دستی حل می‌شود؛ اعلان و صدا را فعال کن.</small>{companionCount>0&&<small>{companionCount.toLocaleString('fa-IR')} آگهی در بانک همراه محفوظ است؛ از تنظیمات مرورگر به آن برو.</small>}</div>}
    </div></div>}
    {source==='all'&&<nav className="radar-result-tabs" aria-label="نمایش نتایج منابع">{[['all','هر دو سایت'],['divar','دیوار'],['sheypoor','شیپور']].map(([value,label])=><button type="button" key={value} aria-pressed={resultView===value} onClick={()=>setResultView(value!)}>{label}</button>)}</nav>}
    {mapSource&&<BusinessContactsView key={source} embedded initialSource={source as 'google-maps'|'neshan'|'balad'|'avval'} initialTopic={topic} initialCity={city==='iran'?'':cityLabel}/>}
    {source!=='public'&&!mapSource&&runtime&&visibleSources.map(site=><section className="source-workspace" key={site} hidden={source==='all'&&resultView!=='all'&&resultView!==site}><h2><Store size={18}/>{site==='divar'?'دیوار':'شیپور'} <span>نتایج</span></h2><CloudCaptureView key={`${runtime.local}:${version}:${site}`} localMode={runtime.local} sourceFilter={site}/></section>)}
    {(source==='public'||publicVisible)&&<section className="panel public-results"><div className="capture-results-heading"><h2><Globe2 size={18}/> تماس‌های عمومی <span>{publicContacts.length.toLocaleString('fa-IR')}</span></h2><a className="ghost-button" aria-label="اکسل تماس‌های عمومی" title="اکسل تماس‌های عمومی" href={`/api/export.xlsx${campaignId?`?campaignId=${campaignId}`:''}`}><Download size={17}/><span>اکسل</span></a></div>{publicContacts.length?publicContacts.map(lead=>{const tel=safeTelHref(lead.phone);const href=safeHttpUrl(lead.url);return <article key={lead.id}><div><h3>{lead.title}</h3><span>{lead.city} · {lead.source}</span></div>{tel?<a href={tel} dir="ltr">{lead.phone}</a>:<span dir="ltr">{lead.phone}</span>}{href&&<a href={href} aria-label={`مشاهدهٔ ${lead.title}`} title="صفحهٔ منبع" target="_blank" rel="noopener noreferrer"><ExternalLink size={17}/></a>}</article>;}):<div className="studio-empty"><Phone size={25}/><p>هنوز تماسی ثبت نشده</p></div>}</section>}
  </div>;
}
