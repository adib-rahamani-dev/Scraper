import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Download, ExternalLink, KeyRound, RefreshCw, ShieldCheck, Trash2, Phone, CheckCheck, Image as ImageIcon } from 'lucide-react';
import HistoryControls from './HistoryControls';
import { browserCommand } from './browser-bridge';
import { safeHttpUrl } from './url-safety';
import { normalizeIranMobile } from '../shared/outreach';
import { iranPhoneAreaInfo } from '../shared/iran-geography';

function safeFaDate(value: string | null | undefined, withTime = false): string {
  if (!value) return '—';
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return '—';
  return withTime ? d.toLocaleString('fa-IR') : d.toLocaleDateString('fa-IR');
}

type Ad = { id: number; source: 'divar' | 'sheypoor'; title: string; url: string; topic: string; city: string; region: string; price: string; description: string; phone: string | null; contact_basis: string; note: string; status: 'new' | 'reviewing' | 'contacted' | 'done'; saved_at: string; images?: string };
type TokenStatus = { active: boolean; createdAt: string | null; expiresAt: string | null };
type CaptureRun = {id:string;source:string;topic:string;city:string;status:string;total:number;processed:number;failed:number;message:string;created_at:string;search_url:string};
const runStatus: Record<string, string> = { running: 'در حال اجرا', paused: 'متوقف', completed: 'تکمیل‌شده', partial: 'تکمیل ناقص', cancelled: 'لغوشده', failed: 'ناموفق' };

async function globalRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...options, headers: { 'content-type': 'application/json', ...options?.headers } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'ارتباط با سرور برقرار نشد.');
  return data as T;
}

export default function CloudCaptureView({localMode=false,sourceFilter=''}:{localMode?:boolean;sourceFilter?:string}) {
  const request=async<T,>(path:string,options?:RequestInit):Promise<T>=>{
    if(!localMode)return await globalRequest<T>(path,options);
    const mapped=path.replace('/api/captured-ads','/api/listings').replace('/api/','/api/companion/');
    const data=await globalRequest<unknown>(mapped,options);
    if(path.startsWith('/api/captured-ads?'))return (data as {listings:T}).listings;
    if(options?.method==='PATCH')return (data as {ad:T}).ad;
    return data as T;
  };
  const exportPath=localMode?'/api/companion/export':'/api/captured-ads/export';
  const [ads, setAds] = useState<Ad[]>([]);
  const [tokenStatus, setTokenStatus] = useState<TokenStatus | null>(null);
  const [freshToken, setFreshToken] = useState('');
  const [keyOpen, setKeyOpen] = useState(false);
  const [keyCopied, setKeyCopied] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'rotate' | 'revoke' | 'bulk-delete' | null>(null);
  const [pendingImport, setPendingImport] = useState<{ items: unknown[]; phoneCount: number } | null>(null);
  const [source, setSource] = useState(sourceFilter);
  const [phoneOnly,setPhoneOnly]=useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [runs,setRuns]=useState<CaptureRun[]>([]);
  const [runId,setRunId]=useState('');
  const runIdRef = useRef('');
  runIdRef.current = runId;
  const [followLatest,setFollowLatest]=useState(true);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const requestGeneration=useRef(0);
  const pendingSaves=useRef(0);
  const [page,setPage]=useState(1);
  const query = useMemo(() => new URLSearchParams({ source:sourceFilter||source, status, search,runId: followLatest ? '' : runId,phoneOnly:phoneOnly?'1':'0' }), [source,sourceFilter,status,search,runId,followLatest,phoneOnly]);
  const exportQuery = useMemo(() => new URLSearchParams({ source:sourceFilter||source, status, search,runId,phoneOnly:phoneOnly?'1':'0' }), [source,sourceFilter,status,search,runId,phoneOnly]);

  const refresh = async () => {
    if(pendingSaves.current>0)return;
    const generation=++requestGeneration.current;
    try {
      const history=(await request<CaptureRun[]>('/api/capture-runs')).filter(run=>!sourceFilter||run.source===sourceFilter);
      if(generation!==requestGeneration.current)return;
      const activeId=followLatest?(history[0]?.id||''):history.some(run=>run.id===runIdRef.current)?runIdRef.current:'';
      const activeQuery=new URLSearchParams({ source:sourceFilter||source, status, search, runId: activeId, phoneOnly: phoneOnly ? '1' : '0' });
      const [list, token] = await Promise.all([request<Ad[]>(`/api/captured-ads?${activeQuery}`), localMode?Promise.resolve(null):request<TokenStatus>('/api/extension-token')]);
      if(generation!==requestGeneration.current)return;
      if(activeId!==runIdRef.current) setRunId(activeId);
      setAds(list); setTokenStatus(token);setRuns(history); setError('');
    } catch (caught) { if(generation===requestGeneration.current)setError(caught instanceof Error ? caught.message : 'خطا در دریافت داده'); }
    finally { if(generation===requestGeneration.current)setLoading(false); }
  };
  useEffect(() => { setLoading(true); void refresh(); return () => { requestGeneration.current++; }; }, [query, followLatest, localMode]);
  useEffect(() => { const timer = window.setInterval(() => void refresh(), 5000); return () => window.clearInterval(timer); }, [query, followLatest, localMode]);
  useEffect(() => { if (!keyCopied) return; const t = window.setTimeout(() => setKeyCopied(false), 2000); return () => window.clearTimeout(t); }, [keyCopied]);

  const createToken = async (confirmed = false) => {
    if (tokenStatus?.active && !confirmed) { setConfirmAction('rotate'); setKeyOpen(true); return; }
    setConfirmAction(null); setBusy(true); setNotice('');
    try {
      const result = await request<{ token: string; expiresAt: string }>('/api/extension-token', { method: 'POST', body: JSON.stringify({ confirm: true }) });
      setFreshToken(result.token); setKeyOpen(true); setNotice('کلید را همین حالا در تنظیمات افزونه ذخیره کن؛ بعداً دوباره نمایش داده نمی‌شود.'); await refresh();
      try { await browserCommand('configure', { token: result.token }); setNotice('افزونه مستقیماً به همین پنل متصل شد.'); } catch {/* Manual connection remains available. */}
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'ساخت کلید ممکن نشد.'); }
    finally { setBusy(false); }
  };
  const revokeToken = async (confirmed = false) => {
    if (!confirmed) { setConfirmAction('revoke'); return; }
    setConfirmAction(null); setBusy(true);
    try { await request('/api/extension-token', { method: 'DELETE' }); setFreshToken(''); setNotice('کلید باطل شد.'); await refresh(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'لغو کلید ممکن نشد.'); }
    finally { setBusy(false); }
  };
  const updateAd = async (ad: Ad, nextStatus: Ad['status'], note: string) => {
    pendingSaves.current++;requestGeneration.current++;setError('');
    try { const result = await request<Ad>(`/api/captured-ads/${ad.id}`, { method: 'PATCH', body: JSON.stringify({ status: nextStatus, note }) }); setAds(items => items.map(item => item.id === ad.id ? {...item,status:result.status,note:result.note} : item)); setNotice('آگهی به‌روزرسانی شد.'); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'ذخیره ممکن نشد.');throw caught; }
    finally { pendingSaves.current--; }
  };
  const bulkStatus = async (nextStatus: Ad['status']) => {
    if (localMode || !selectedIds.length) return;
    setBusy(true); setError('');
    try {
      const res = await globalRequest<{ changed: number }>('/api/captured-ads/bulk-status', { method: 'POST', body: JSON.stringify({ ids: selectedIds, status: nextStatus }) });
      setAds(items => items.map(item => selectedIds.includes(item.id) ? { ...item, status: nextStatus } : item));
      setNotice(`وضعیت ${res.changed.toLocaleString('fa-IR')} آگهی تغییر کرد.`);
      setSelectedIds([]);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'تغییر گروهی انجام نشد.'); }
    finally { setBusy(false); }
  };
  const bulkDelete = async (confirmed = false) => {
    if (localMode || !selectedIds.length) return;
    if (!confirmed) { setConfirmAction('bulk-delete'); return; }
    setConfirmAction(null); setBusy(true); setError('');
    try {
      const res = await globalRequest<{ changed: number }>('/api/captured-ads/bulk-delete', { method: 'POST', body: JSON.stringify({ ids: selectedIds, confirm: true }) });
      setNotice(`${res.changed.toLocaleString('fa-IR')} آگهی حذف شد.`);
      setSelectedIds([]);
      await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'حذف گروهی انجام نشد.'); }
    finally { setBusy(false); }
  };
  const importLocal = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 1_800_000) { setError('فایل بزرگ‌تر از حد مجاز است؛ آن را به دسته‌های کوچک‌تر تقسیم کن.'); return; }
    try {
      const parsed = JSON.parse(await file.text()) as { format?: string; items?: unknown[] };
      if (parsed.format !== 'lead-radar-local-ads-v1' || !Array.isArray(parsed.items) || !parsed.items.length) throw new Error('این فایل، خروجی JSON همراه محلی رادار نیست.');
      const phoneCount = parsed.items.filter(item => Boolean((item as { phone?: unknown })?.phone)).length;
      setPendingImport({ items: parsed.items, phoneCount });
      setError('');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'انتقال فایل ممکن نشد.'); }
  };
  const confirmImportLocal = async () => {
    if (!pendingImport) return;
    setBusy(true); setError('');
    try {
      const result = await request<{ saved: number; duplicate: number; phones: number }>('/api/captured-ads/import', { method: 'POST', body: JSON.stringify({ confirm: true, items: pendingImport.items }) });
      setNotice(`${result.saved.toLocaleString('fa-IR')} آگهی تازه، ${result.duplicate.toLocaleString('fa-IR')} تکراری و ${result.phones.toLocaleString('fa-IR')} شماره در همین کامپیوتر پردازش شد.`);
      setPendingImport(null);
      await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'انتقال فایل ممکن نشد.'); }
    finally { setBusy(false); }
  };

  const totalPhones = ads.filter(ad => ad.phone).length;
  const openLocalAd=async(ad:Ad)=>{try{await request(`/api/captured-ads/${ad.id}/enrich`,{method:'POST',body:'{}'});setNotice('آگهی در مرورگر اصلی باز شد؛ اطلاعات تماس را آنجا نمایش بده.');}catch(error){setError(error instanceof Error?error.message:'بازکردن ممکن نشد.');}};
  const captureLocalContact=async(ad:Ad,basis:string)=>{if(localMode)await request(`/api/captured-ads/${ad.id}/reveal-contact`,{method:'POST',body:JSON.stringify({basis,confirmed:true})});else await browserCommand('reveal-contact',{source:ad.source,url:ad.url,basis,confirmed:true});setNotice('تماس همین آگهی باز و شمارهٔ نمایان ثبت شد.');await refresh();};
  const selectedRun=runs.find(run=>run.id===runId);
  useEffect(()=>setPage(1),[query,followLatest]);
  const pages=Math.max(1,Math.ceil(ads.length/30));
  const currentPage=Math.min(page,pages);
  const pageAds=ads.slice((currentPage-1)*30,currentPage*30);
  const toggleSelect=(id:number)=>setSelectedIds(curr=>curr.includes(id)?curr.filter(x=>x!==id):[...curr,id]);
  const toggleAllPage=()=>{
    const pageIds=pageAds.map(a=>a.id);
    const allSelected=pageIds.every(id=>selectedIds.includes(id));
    setSelectedIds(curr=>allSelected?curr.filter(id=>!pageIds.includes(id)):[...new Set([...curr,...pageIds])]);
  };

  return <div className="cloud-view">
    <div className="page-head"><div><p>{localMode?'بانک مرورگر همراه — جدا از افزونه':'بانک افزونهٔ متصل به همین پنل'}</p><h1>آگهی‌های مرورگر</h1><span>جزئیات هر جست‌وجو و تماس‌های ثبت‌شدهٔ آگهی‌های انتخابی.</span></div><div className="page-actions"><button className="ghost-button" onClick={() => void refresh()}><RefreshCw size={16} /> تازه‌سازی</button><a className="primary-button" href={`${exportPath}.xlsx?${exportQuery}`}><Download size={17} /> اکسل XLSX</a><a className="ghost-button" href={`${exportPath}.csv?${exportQuery}`}>CSV</a></div></div>
    {error && <div className="cloud-message cloud-error" role="alert">{error}</div>}{notice && <div className="cloud-message" role="status">{notice}</div>}
    <section hidden={localMode} className="capture-welcome panel"><div><span className="capture-connection"><i className={tokenStatus?.active?'connected':''} />{tokenStatus?.active?'کلید اتصال فعال':'افزونه را متصل کن'}</span><h2>جست‌وجو در Chrome خودت</h2><p>موضوع و شهر را بده؛ جزئیات جمع می‌شوند. تماس انتخابی را با دکمهٔ زیر همان آگهی ثبت کن.</p></div><a className="ghost-button" href="/lead-radar-extension.zip" download title="دانلود افزونه"><Download size={17} /> افزونه</a>{!tokenStatus?.active&&<button className="primary-button" disabled={busy} onClick={()=>void createToken()}><KeyRound size={17}/> اتصال</button>}</section>
    <details hidden={localMode} className="panel capture-disclosure" open={keyOpen} onToggle={e => setKeyOpen((e.currentTarget as HTMLDetailsElement).open)}><summary><KeyRound size={19} /> اتصال افزونه به این کامپیوتر</summary><div className="cloud-setup"><div><p>۱. <a href="/lead-radar-extension.zip" download>افزونهٔ جدید را دانلود و استخراج کن.</a> ۲. در <code dir="ltr">chrome://extensions</code> با Load unpacked نصب کن؛ برای نسخهٔ قبلی فایل‌ها را جایگزین و Reload بزن. ۳. همین پنل را در همان Chrome باز کن و دکمهٔ اتصال را بزن.</p><p>اگر اتصال مستقیم ممکن نشد، کلید را در تنظیمات افزونه وارد کن. اطلاعات، شماره‌ها و خروجی‌ها فقط در پایگاه SQLite همین کامپیوتر ذخیره می‌شوند؛ ورود و کد پیامکی داخل سایت اصلی است.</p></div><div className="cloud-key-actions"><div className="cloud-token-state">{tokenStatus?.active ? `کلید محلی فعال تا ${safeFaDate(tokenStatus.expiresAt)}` : 'افزونه هنوز به بانک محلی متصل نشده.'}</div>{confirmAction === 'rotate' ? <><button className="primary-button" disabled={busy} onClick={() => void createToken(true)}>تأیید جایگزینی کلید قبلی</button><button className="ghost-button" onClick={() => setConfirmAction(null)}>انصراف</button></> : <button className="primary-button" disabled={busy} onClick={() => void createToken()}><KeyRound size={16} /> {tokenStatus?.active ? 'اتصال مجدد / کلید جدید' : 'اتصال افزونه به پنل محلی'}</button>}{tokenStatus?.active && (confirmAction === 'revoke' ? <><button className="ghost-button danger-button" disabled={busy} onClick={() => void revokeToken(true)}>تأیید قطع اتصال</button><button className="text-button" onClick={() => setConfirmAction(null)}>لغو</button></> : <button className="ghost-button" disabled={busy} onClick={() => void revokeToken()}><Trash2 size={16} /> قطع اتصال</button>)}</div>{freshToken && <div className="cloud-fresh-token"><code dir="ltr">{freshToken}</code><button className="ghost-button" onClick={() => void navigator.clipboard.writeText(freshToken).then(() => setKeyCopied(true)).catch(() => setError('اجازهٔ کپی داده نشد؛ کلید را دستی کپی کن.'))}><Copy size={16} /> {keyCopied ? 'کپی شد' : 'کپی کلید'}</button></div>}</div></details>
    <details hidden={localMode} className="panel capture-disclosure"><summary>واردکردن داده‌های همراه به بانک افزونه</summary><div className="cloud-import"><div><p>از همراه <a href="http://127.0.0.1:4311/api/export.json" target="_blank" rel="noopener noreferrer">خروجی JSON محلی</a> بگیر و اینجا وارد کن. هیچ داده‌ای به ابر ارسال نمی‌شود؛ شماره‌های تکراری بررسی می‌شوند.</p></div><label>انتخاب فایل JSON<input type="file" accept=".json,application/json" disabled={busy} onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void importLocal(file); }} /></label></div>{pendingImport && <div className="cloud-message" role="region" aria-label="تأیید واردکردن فایل"><span>آیا {pendingImport.items.length.toLocaleString('fa-IR')} آگهی (شامل {pendingImport.phoneCount.toLocaleString('fa-IR')} شماره) وارد شوند؟</span><div className="bulk-actions-btns"><button type="button" className="primary-button" disabled={busy} onClick={() => void confirmImportLocal()}>تأیید و واردکردن</button><button type="button" className="ghost-button" disabled={busy} onClick={() => setPendingImport(null)}>انصراف</button></div></div>}</details>
    <div className="cloud-stats"><span>آگهی‌های این فیلتر: <b>{ads.length.toLocaleString('fa-IR')}</b></span><span>شمارهٔ ثبت‌شده: <b>{totalPhones.toLocaleString('fa-IR')}</b></span><span><ShieldCheck size={15} /> شماره فقط پس از نمایان‌شدن و تأیید دستی ثبت می‌شود.</span></div>
<section className="panel capture-results-toolbar"><div className="capture-results-heading"><h2>نتایج و تاریخچهٔ جست‌وجو</h2><div className="history-actions"><a className="primary-button" href={`${exportPath}.xlsx?${exportQuery}`}><Download size={16}/> دریافت اکسل</a><a className="ghost-button" href={`${exportPath}.csv?${exportQuery}`}>CSV</a></div><span>{runs.length.toLocaleString('fa-IR')} اجرا در تاریخچه</span></div><label>خروجی جست‌وجو <select aria-label="اجرای جست‌وجو" value={followLatest?'latest':runId} onChange={event=>{setFollowLatest(event.target.value==='latest');if(event.target.value!=='latest')setRunId(event.target.value);}}><option value="latest">آخرین جست‌وجو — به‌روزرسانی خودکار</option><option value="">همهٔ بانک آگهی‌ها</option>{runs.map(run=><option key={run.id} value={run.id}>{run.topic||'جست‌وجو'} · {run.city} · {safeFaDate(run.created_at, true)} · {run.processed}/{run.total}</option>)}</select></label>{selectedRun&&<div className="capture-run-progress" role="status"><div><strong>{runStatus[selectedRun.status]||selectedRun.status}</strong><span>{selectedRun.processed.toLocaleString('fa-IR')} / {selectedRun.total.toLocaleString('fa-IR')} آگهی · {selectedRun.message}</span>{safeHttpUrl(selectedRun.search_url)&&<a href={safeHttpUrl(selectedRun.search_url)!} target="_blank" rel="noopener noreferrer">صفحهٔ جست‌وجو <ExternalLink size={13}/></a>}</div><progress aria-label="پیشرفت استخراج" max={Math.max(1,selectedRun.total)} value={Math.min(Math.max(1,selectedRun.total),Math.max(0,selectedRun.processed+selectedRun.failed))}/></div>}<details className="history-disclosure"><summary>مدیریت و پاک‌سازی تاریخچه</summary><HistoryControls path={localMode?"/api/companion/capture-runs":"/api/capture-runs"} selectedId={selectedRun?.id} selectedStatus={selectedRun?.status} refreshKey={runs.map(run=>`${run.id}:${run.status}`).join(',')} onChanged={refresh} /></details></section>
    <div className="cloud-filters"><input aria-label="جست‌وجو" placeholder="عنوان، موضوع، شهر یا شماره…" value={search} onChange={event => setSearch(event.target.value)} /><select aria-label="منبع" value={source} onChange={event => setSource(event.target.value)}><option value="">همهٔ منابع</option><option value="divar">دیوار</option><option value="sheypoor">شیپور</option></select><select aria-label="وضعیت" value={status} onChange={event => setStatus(event.target.value)}><option value="">همهٔ وضعیت‌ها</option><option value="new">جدید</option><option value="reviewing">در بررسی</option><option value="contacted">تماس‌گرفته</option><option value="done">پایان‌یافته</option></select></div>
    <div className="cloud-filter-bar">
      <label className="phone-only-control"><input type="checkbox" checked={phoneOnly} onChange={event=>setPhoneOnly(event.target.checked)}/> فقط آگهی‌های دارای شمارهٔ ثبت‌شده</label>
      {!localMode && pageAds.length > 0 && <button type="button" className="text-button" onClick={toggleAllPage}>{pageAds.every(a => selectedIds.includes(a.id)) ? 'لغو انتخاب صفحه' : 'انتخاب همهٔ صفحه'}</button>}
    </div>
    {!localMode && selectedIds.length > 0 && (
      <div className="bulk-action-bar panel" role="region" aria-label="عملیات گروهی آگهی‌ها">
        <span><b>{selectedIds.length.toLocaleString('fa-IR')}</b> آگهی انتخاب شده</span>
        <div className="bulk-actions-btns">
          <button type="button" className="ghost-button" disabled={busy} onClick={() => void bulkStatus('reviewing')}>در بررسی</button>
          <button type="button" className="ghost-button" disabled={busy} onClick={() => void bulkStatus('contacted')}>تماس‌گرفته</button>
          <button type="button" className="ghost-button" disabled={busy} onClick={() => void bulkStatus('done')}>پایان‌یافته</button>
          {confirmAction === 'bulk-delete' ? (
            <>
              <button type="button" className="ghost-button danger-button" disabled={busy} onClick={() => void bulkDelete(true)}><Trash2 size={14}/> تأیید حذف {selectedIds.length.toLocaleString('fa-IR')} آگهی</button>
              <button type="button" className="text-button" onClick={() => setConfirmAction(null)}>لغو</button>
            </>
          ) : (
            <button type="button" className="ghost-button danger-button" disabled={busy} onClick={() => void bulkDelete()}><Trash2 size={14}/> حذف</button>
          )}
          <button type="button" className="text-button" onClick={() => setSelectedIds([])}>انصراف</button>
        </div>
      </div>
    )}
    <p className="muted">{phoneOnly?'اکسل و CSV فقط شماره‌های ثبت‌شدهٔ همین فیلتر را دارند.':'اکسل و CSV شامل تمام آگهی‌های نمایش‌داده‌شده‌اند؛ خانهٔ شمارهٔ ثبت‌نشده خالی می‌ماند.'}</p>
    {!loading&&ads.length===0&&phoneOnly&&<button className="ghost-button" onClick={()=>setPhoneOnly(false)}>نمایش آگهی‌ها برای ثبت تماس و خروجی کامل</button>}
{ads.length>30&&<nav className="capture-pagination" aria-label="صفحه‌بندی آگهی‌ها"><button className="ghost-button" disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>صفحهٔ قبل</button><span>صفحهٔ {currentPage.toLocaleString('fa-IR')} از {pages.toLocaleString('fa-IR')} · خروجی شامل تمام نتایج این فیلتر است</span><button className="ghost-button" disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)}>صفحهٔ بعد</button></nav>}
{loading ? <div className="cloud-empty">در حال دریافت…</div> : !ads.length ? <div className="cloud-empty">{phoneOnly?'در این جست‌وجو هنوز شمارهٔ تأییدشده‌ای ثبت نشده؛ آگهی بدون شماره سرنخ تماس محسوب نمی‌شود.':'هنوز آگهی‌ای در این جست‌وجو ثبت نشده است.'}</div> : <div className="cloud-list">{pageAds.map(ad => <AdCard key={ad.id} ad={ad} selectable={!localMode} selected={selectedIds.includes(ad.id)} onToggle={()=>toggleSelect(ad.id)} onSave={updateAd} onOpen={localMode?openLocalAd:undefined} onContact={captureLocalContact} />)}</div>}
  </div>;
}

function AdCard({ ad, selectable, selected, onToggle, onSave, onOpen, onContact }: { ad: Ad; selectable?: boolean; selected?: boolean; onToggle?: () => void; onSave: (ad: Ad, status: Ad['status'], note: string) => Promise<void>;onOpen?:(ad:Ad)=>Promise<void>;onContact?:(ad:Ad,basis:string)=>Promise<void> }) {
  const [status, setStatus] = useState<Ad['status']>(ad.status);
  const [note, setNote] = useState(ad.note);
  const [saveBusy,setSaveBusy]=useState(false);
  const [saveError,setSaveError]=useState('');
  const [saved,setSaved]=useState(false);
  const [copied,setCopied]=useState(false);
  const draftChanged=useRef(false);
  useEffect(()=>{if(!draftChanged.current){setStatus(ad.status);setNote(ad.note);}},[ad.status,ad.note]);
  useEffect(()=>{if(!copied)return;const t=window.setTimeout(()=>setCopied(false),2000);return()=>window.clearTimeout(t);},[copied]);
  const save=async()=>{if(saveBusy)return;setSaveBusy(true);setSaveError('');setSaved(false);try{await onSave(ad,status,note);draftChanged.current=false;setSaved(true);}catch(error){setSaveError(error instanceof Error?error.message:'ذخیره انجام نشد؛ یادداشت شما حفظ شده است.');}finally{setSaveBusy(false);}};
  const [contactBusy,setContactBusy]=useState(false);const [contactError,setContactError]=useState('');
  const contact=async(basis:'public-business'|'direct-consent')=>{setContactBusy(true);setContactError('');try{await onContact?.(ad,basis);}catch(error){setContactError(error instanceof Error?error.message:'ثبت شماره ممکن نشد.');}finally{setContactBusy(false);}};
  let attributes:Array<{label:string;value:string}>=[];
  try{const value=JSON.parse((ad as Ad & {attributes?:string}).attributes||'[]');if(Array.isArray(value))attributes=value;}catch{}
  let images: string[] = [];
  try { const parsed = JSON.parse(ad.images || '[]'); if (Array.isArray(parsed)) images = parsed.map(x => typeof x === 'string' ? safeHttpUrl(x) : null).filter((x): x is string => Boolean(x)); } catch {}
  const phoneMeta = ad.phone ? iranPhoneAreaInfo(ad.phone) : null;
  const mobile = ad.phone ? normalizeIranMobile(ad.phone) : null;
  const adHref = safeHttpUrl(ad.url);

  return <article className={`cloud-ad panel ${selected ? 'selected-card' : ''}`}>
    {onContact&&<div className="contact-card"><p><Phone size={14}/> ثبت تماس همین آگهی</p><div className="contact-actions"><button className="primary-button" title="نمایش و ثبت شمارهٔ عمومی این کسب‌وکار" disabled={contactBusy} onClick={()=>void contact('public-business')}><Phone size={15}/>{contactBusy?'در حال بررسی همین آگهی…':'تماس عمومیِ کسب‌وکار'}</button><button className="ghost-button" disabled={contactBusy} onClick={()=>void contact('direct-consent')}><CheckCheck size={15}/> رضایت مستقیم دارم</button>{onOpen&&<button className="ghost-button" disabled={contactBusy} onClick={()=>{setContactBusy(true);void onOpen(ad).finally(()=>setContactBusy(false));}}>بازکردن آگهی</button>}</div>{contactError&&<div className="cloud-message cloud-error" role="alert">{contactError}</div>}</div>}
    <div className="cloud-ad-main">
      <div className="cloud-ad-tags">
        {selectable && <input type="checkbox" checked={Boolean(selected)} onChange={onToggle} aria-label={`انتخاب ${ad.title}`} className="card-select-check" />}
        <span>{ad.source==='divar'?'دیوار':'شیپور'}</span>{ad.city&&<span>{ad.city}</span>}{ad.region&&<span>{ad.region}</span>}{ad.topic&&<span>{ad.topic}</span>}{phoneMeta && <span className="phone-meta-chip">{phoneMeta.label}</span>}
      </div>
      <h3>{ad.title}</h3>{ad.description?<details className="ad-description"><summary>توضیحات کامل آگهی</summary><p style={{whiteSpace:'pre-wrap'}}>{ad.description}</p></details>:<p>{ad.price||'جزئیات بیشتر در صفحهٔ آگهی'}</p>}
      {attributes.length>0&&<details><summary>مشخصات آگهی ({attributes.length})</summary><dl>{attributes.map(a=><div key={a.label}><dt>{a.label}</dt><dd>{a.value}</dd></div>)}</dl></details>}
      {images.length>0&&<details><summary><ImageIcon size={13}/> تصاویر آگهی ({images.length})</summary><div className="ad-thumbs">{images.slice(0,8).map((src,i)=><a key={i} href={src} target="_blank" rel="noopener noreferrer"><img src={src} alt={`${ad.title} ${i+1}`} loading="lazy"/></a>)}</div></details>}
      <div className="cloud-ad-meta">{ad.price&&<span>{ad.price}</span>}<span>{safeFaDate(ad.saved_at)}</span>{adHref&&<a href={adHref} target="_blank" rel="noopener noreferrer">مشاهدهٔ آگهی <ExternalLink size={13}/></a>}</div>
    </div>
    <div className="cloud-ad-side"><strong dir={ad.phone?'ltr':'rtl'}>{ad.phone||(contactError?'ثبت تماس ناموفق':'فقط جزئیات آگهی ثبت شده')}</strong>{ad.phone&&<div className="ad-phone-actions"><button type="button" className="ghost-button" onClick={()=>void navigator.clipboard.writeText(ad.phone!).then(()=>setCopied(true)).catch(()=>setSaveError('اجازهٔ کپی داده نشد.'))}><Copy size={13}/> {copied?'کپی شد':'کپی'}</button>{mobile&&<a className="ghost-button whatsapp-link" href={`https://wa.me/98${mobile.slice(1)}?text=${encodeURIComponent(`سلام وقت بخیر، درباره آگهی «${ad.title}» تماس گرفتم.`)}`} target="_blank" rel="noopener noreferrer">واتساپ <ExternalLink size={12}/></a>}</div>}<small>{ad.phone?`مبنای ثبت: ${ad.contact_basis==='direct-consent'?'رضایت مستقیم':'شمارهٔ عمومی کسب‌وکار'}`:contactError||'صف جزئیات، شمارهٔ تماس دریافت نمی‌کند؛ از دکمهٔ ثبت تماس همین آگهی استفاده کن.'}</small><select aria-label={`وضعیت ${ad.title}`} value={status} disabled={saveBusy} onChange={event=>{draftChanged.current=true;setSaved(false);setStatus(event.target.value as Ad['status']);}}><option value="new">جدید</option><option value="reviewing">در بررسی</option><option value="contacted">تماس‌گرفته</option><option value="done">پایان‌یافته</option></select><textarea aria-label={`یادداشت ${ad.title}`} rows={2} placeholder="یادداشت پیگیری" value={note} disabled={saveBusy} onChange={event=>{draftChanged.current=true;setSaved(false);setNote(event.target.value);}}/><button className="ghost-button" disabled={saveBusy} onClick={()=>void save()}>{saveBusy?'در حال ذخیره…':saved?'ذخیره شد':'ذخیرهٔ وضعیت'}</button>{draftChanged.current&&!saveBusy&&<small className='draft-indicator'>تغییرات ذخیره‌نشده</small>}{saveError&&<p className='cloud-message cloud-error' role='alert'>{saveError}</p>}</div>
  </article>;
}
