import { Activity, ArrowUpLeft, CheckCircle2, Database, MapPin, TriangleAlert } from 'lucide-react';
import type { DashboardData } from '../shared/types';

const fa = (value: number) => value.toLocaleString('fa-IR');
const statuses: Record<string,string> = {running:'در حال اجرا',queued:'در صف',paused:'منتظر اقدام',completed:'تکمیل‌شده',partial:'تکمیل ناقص',failed:'ناموفق',cancelled:'لغوشده',skipped:'نیازمند بررسی'};
export default function BankInsights({ data, onRuns, onAds }: { data: DashboardData; onRuns: () => void; onAds: () => void }) {
  const info=data.insights;
  if(!info)return null;
  const coverage=data.stats.totalLeads ? Math.round(info.withPhone/data.stats.totalLeads*100) : 0;
  const difference=info.weekCurrent-info.weekPrevious;
  const growth=info.weekPrevious ? Math.round(difference/info.weekPrevious*100) : null;
  const maxCity=Math.max(1,...info.cities.map(city=>city.count));
  const runCounts=new Map<string,number>();
  for(const run of [...info.publicRuns,...info.captureRuns])runCounts.set(run.status,(runCounts.get(run.status)||0)+run.count);
  const attention=['paused','failed','partial'].reduce((sum,status)=>sum+(runCounts.get(status)||0),0);
  return <>
    <div className="insights-comparison" role="note"><Activity size={18}/><span>۷ روز اخیر: <b>{fa(info.weekCurrent)}</b> رکورد · ۷ روز قبل: <b>{fa(info.weekPrevious)}</b> رکورد</span><strong className={difference<0?'decreasing':difference>0?'increasing':'neutral'}>{growth===null?(info.weekCurrent?'اولین ثبت‌ها در این بازه':'هنوز داده‌ای نیست'):`${fa(Math.abs(growth))}٪ ${difference<0?'کاهش':difference>0?'افزایش':'بدون تغییر'}`}</strong><small>مبنای روز: ساعت تهران</small></div>
    <div className="insights-grid">
      <article className="overview-panel bank-quality"><header><div><h2>کیفیت بانک اطلاعات</h2><p>هر رکورد با شمارهٔ یکتا برابر نیست</p></div><Database size={20}/></header><div className="quality-headline"><strong>{fa(coverage)}٪</strong><span>رکوردها شمارهٔ ثبت‌شده دارند</span></div><progress aria-label="درصد رکوردهای دارای شماره" max={100} value={coverage}/><dl><div><dt>دارای شماره</dt><dd>{fa(info.withPhone)}</dd></div><div><dt>بدون شماره</dt><dd>{fa(info.withoutPhone)}</dd></div><div><dt>تکرار شماره بین بانک‌ها</dt><dd>{fa(info.repeatedPhones)}</dd></div></dl><p className="insights-footnote">سرنخ‌های عمومی: {fa(info.publicLeads)} · آگهی‌ها: {fa(info.capturedAds)}؛ بانک همراه جداست.</p></article>
      <article className="overview-panel city-insights"><header><div><h2>شهرهای پربازده</h2><p>پنج شهر با بیشترین رکورد ذخیره‌شده</p></div><MapPin size={20}/></header>{info.cities.length?<ol>{info.cities.map((city,index)=><li key={city.city}><span className="city-rank">{fa(index+1)}</span><div><span>{city.city}</span><div className="city-track"><i style={{width:`${city.count/maxCity*100}%`}}/></div></div><b>{fa(city.count)}</b></li>)}</ol>:<p className="insights-empty">پس از ثبت شهرِ رکوردها، این گزارش نمایش داده می‌شود.</p>}</article>
    </div>
    <article className="overview-panel queue-insights"><header><div><h2>وضعیت اجراهای پنل</h2><p>منابع عمومی و افزونه؛ تاریخچهٔ حذف‌شده در این شمارش نیست</p></div>{attention?<TriangleAlert size={20}/>:<CheckCircle2 size={20}/>}</header><div className="queue-summary">{runCounts.size?[...runCounts].map(([status,count])=><span className={`queue-count ${status}`} key={status}>{statuses[status]||status}<b>{fa(count)}</b></span>):<p className="insights-empty">هنوز اجرایی در تاریخچه ثبت نشده است.</p>}</div>{attention>0&&<p className="queue-attention">{fa(attention)} اجرا نیازمند بررسی است؛ جزئیات خطا و محل توقف را در تاریخچه ببین.</p>}<div className="insights-actions"><button className="text-button" onClick={onRuns}>تاریخچهٔ منابع عمومی <ArrowUpLeft size={16}/></button><button className="text-button" onClick={onAds}>نتایج و تاریخچهٔ افزونه <ArrowUpLeft size={16}/></button></div></article>
  </>;
}
