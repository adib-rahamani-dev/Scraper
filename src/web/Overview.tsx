import { useState } from 'react';
import { Activity, ArrowUpLeft, ArrowUpRight, CalendarDays, Check, Copy, Database, ExternalLink, Globe2, Phone, Sparkles, Target, Users } from 'lucide-react';
import type { DashboardData, Lead } from '../shared/types';
import BankInsights from './BankInsights';

const number = (value: number) => value.toLocaleString('fa-IR');
const names: Record<string, string> = { divar: 'دیوار', sheypoor: 'شیپور', 'iran-tejarat': 'ایران تجارت', niyazban: 'نیازبان', generic: 'وب‌سایت عمومی', 'google-maps': 'گوگل مپ', neshan: 'نشان', balad: 'بلد', avval: 'کتاب اول' };
const colors = ['#818cf8', '#a78bfa', '#f59e0b', '#34d399', '#38bdf8'];

export default function Overview({ data, leads, onLeads, onRuns, onSearch, onAds }: { data: DashboardData; leads: Lead[]; onLeads: () => void; onRuns: () => void; onSearch: () => void; onAds: () => void }) {
  const [period, setPeriod] = useState<'week' | 'today' | 'fortnight'>('week');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const days = period === 'today' ? data.dailyCounts.slice(-1) : period === 'fortnight' ? data.insights?.recentDays ?? data.dailyCounts : data.dailyCounts;
  const maximum = Math.max(2, ...days.map(day => day.count));
  const total = days.reduce((sum, day) => sum + day.count, 0);
  const sourcesTotal = data.sourceCounts.reduce((sum, source) => sum + source.count, 0);
  let offset = 0;
  const segments = data.sourceCounts.map((source, index) => {
    const start = offset;
    offset += sourcesTotal ? source.count / sourcesTotal * 100 : 0;
    return `${colors[index % colors.length]} ${start}% ${offset}%`;
  });
  const statusCount=(status:string)=>data.insights?.leadStatuses.find(item=>item.status===status)?.count ?? leads.filter(lead=>lead.status===status).length;
  const qualified = statusCount('qualified');
  const contacted = statusCount('contacted');
  const recentLeads = (data.recentLeads?.length ? data.recentLeads : leads).slice(0, 5);
  const copyPhone = async (id: number, phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(curr => curr === id ? null : curr), 2000);
    } catch { /* ignore */ }
  };
  const cards = [
    { label: 'کل رکوردهای بانک', value: data.stats.totalLeads, detail: 'سرنخ‌های عمومی و آگهی‌ها', Icon: Database, tone: 'purple' },
    { label: 'شماره‌های یکتا', value: data.stats.uniquePhones, detail: 'شماره‌های واقعاً ذخیره‌شده', Icon: Phone, tone: 'peach' },
    { label: 'ثبت امروز', value: data.stats.todayLeads, detail: 'رکوردهای تازهٔ بانک', Icon: ArrowUpRight, tone: 'mint' },
    { label: 'اجراهای در جریان', value: data.stats.runningJobs, detail: 'صف‌های پنل و افزونه', Icon: Activity, tone: 'blue' },
  ];
  return <section className="overview" aria-label="نمای کلی عملکرد">
    <header className="overview-heading"><div><span className="overview-eyebrow">میزکار هوشمند رادار لید</span><h1>از جست‌وجو تا یک ارتباط تازه<span>.</span></h1><p>مسیر کشف، جمع‌آوری و پیگیری سرنخ‌ها را به‌صورت زنده اینجا دنبال کن.</p></div><button className="primary-button" onClick={onSearch}><Target size={17}/> شروع جست‌وجو <ArrowUpLeft size={16}/></button></header>
    <div className="overview-kpis">{cards.map(({ label, value, detail, Icon, tone }) => <article className={`overview-kpi ${tone}`} key={label}><div className="overview-kpi-top"><span>{label}</span><i><Icon size={19}/></i></div><strong>{number(value)}</strong><div className="overview-kpi-bottom"><span>{detail}</span><span className="kpi-decoration" aria-hidden="true"><i/><i/><i/><i/><i/><i/><i/></span></div></article>)}</div>
    <div className="overview-charts">
      <article className="overview-panel discovery-chart"><header><div><h2>روند جمع‌آوری</h2><p>ثبت رکورد در بانک محلی</p></div><div className="period-switch" role="group" aria-label="بازهٔ نمودار"><button aria-pressed={period === 'week'} onClick={() => setPeriod('week')}>۷ روز اخیر</button><button aria-pressed={period === 'today'} onClick={() => setPeriod('today')}>امروز</button>{data.insights&&<button aria-pressed={period === 'fortnight'} onClick={() => setPeriod('fortnight')}>۱۴ روز</button>}</div></header><div className="chart-summary"><strong>{number(total)}</strong><span>رکورد در این بازه</span><span className="chart-key"><i/> تعداد ثبت</span></div>
        <div className="discovery-plot" data-period={period} role="img" aria-label={`روند جمع‌آوری: ${days.map(day => `${day.day}: ${number(day.count)}`).join('، ') || 'هنوز داده‌ای ثبت نشده'}`}><div className="chart-scale"><span>{number(maximum)}</span><span>{number(Math.round(maximum / 2))}</span><span>۰</span></div><div className="discovery-bars">{days.map(day => <div className="discovery-day" key={day.day}><div className="discovery-track"><div style={{ height: `${day.count / maximum * 100}%` }} title={`${day.day}: ${number(day.count)} رکورد`}/></div><span>{new Intl.DateTimeFormat('fa-IR', period==='fortnight'?{day:'numeric',timeZone:'UTC'}:{weekday:'short',timeZone:'UTC'}).format(new Date(`${day.day}T12:00:00Z`))}</span><small>{number(day.count)}</small></div>)}</div>{total === 0 && <span className="chart-empty">با اولین ثبت، نمودارت شکل می‌گیرد</span>}</div>
      </article>
      <article className="overview-panel distribution-chart"><header><div><h2>سهم هر منبع</h2><p>ترکیب رکوردهای بانک</p></div><Globe2 size={19}/></header><div className="overview-donut" role="img" aria-label={`توزیع ${number(sourcesTotal)} رکورد بین ${number(data.sourceCounts.length)} منبع`} style={{ background: segments.length ? `conic-gradient(${segments.join(',')})` : 'var(--panel-2)' }}><div><strong>{number(sourcesTotal)}</strong><span>کل رکوردها</span></div></div><div className="overview-legend">{data.sourceCounts.length ? data.sourceCounts.map((source, index) => <div key={source.source}><i style={{ background: colors[index % colors.length] }}/><span>{names[source.source] || source.source}</span><b>{number(source.count)}</b><small>{number(sourcesTotal?Math.round(source.count / sourcesTotal * 100):0)}٪</small></div>) : <p>هنوز منبعی در بانک ثبت نشده</p>}</div></article>
    </div>
    <div className="overview-bottom"><article className="overview-panel followup-panel"><header><div><h2>نبض پیگیری</h2><p>وضعیت سرنخ‌های عمومی</p></div><button className="text-button" onClick={onLeads}>بانک سرنخ‌ها <ArrowUpLeft size={16}/></button></header><div className="followup-metrics"><div><i><Users size={18}/></i><strong>{number(statusCount('new'))}</strong><span>جدید</span></div><div><i><Target size={18}/></i><strong>{number(qualified)}</strong><span>باارزش</span></div><div><i><Phone size={18}/></i><strong>{number(contacted)}</strong><span>پیگیری‌شده</span></div></div></article><article className="overview-callout"><span><CalendarDays size={20}/> قدم بعدی</span><h2>جست‌وجوهایت را در جریان نگه دار.</h2><p>وضعیت اجراها، توقف‌ها و نتایج هر پویش را ببین.</p><button onClick={onRuns}>مشاهدهٔ تاریخچه اجرا <ArrowUpLeft size={17}/></button><div className="callout-orbit" aria-hidden="true"><i/><i/><Target size={40}/></div></article></div>
    {recentLeads.length > 0 && (
      <article className="overview-panel recent-leads-feed" aria-label="تازه‌ترین سرنخ‌ها">
        <header>
          <div><h2><Sparkles size={16}/> تازه‌ترین سرنخ‌های ثبت‌شده</h2><p>دسترسی سریع به آخرین شماره‌ها و ارتباط مستقیم</p></div>
          <button className="text-button" onClick={onLeads}>همهٔ سرنخ‌ها <ArrowUpLeft size={15}/></button>
        </header>
        <div className="recent-leads-grid">
          {recentLeads.map(lead => (
            <div className="recent-lead-row" key={lead.id}>
              <div className="recent-lead-info">
                <b title={lead.title}>{lead.title}</b>
                <small>{names[lead.source] || lead.source}{lead.city ? ` · ${lead.city}` : ''}{lead.category ? ` · ${lead.category}` : ''}</small>
              </div>
              <div className="recent-lead-actions">
                {lead.phone ? (
                  <>
                    <a href={`tel:${lead.phone}`} dir="ltr" className="recent-phone-pill">{lead.phone}</a>
                    <button type="button" className="icon-btn mini-btn" title="کپی شماره" aria-label={`کپی ${lead.phone}`} onClick={() => void copyPhone(lead.id, lead.phone)}>
                      {copiedId === lead.id ? <Check size={14}/> : <Copy size={14}/>}
                    </button>
                    {lead.phone.startsWith('09') && (
                      <a className="whatsapp-quick-link" href={`https://wa.me/98${lead.phone.slice(1)}?text=${encodeURIComponent(`سلام وقت بخیر، درباره «${lead.title}» تماس گرفتم.`)}`} target="_blank" rel="noreferrer">واتساپ</a>
                    )}
                  </>
                ) : <span className="muted">بدون شماره</span>}
                <a className="icon-btn mini-btn" href={lead.url} target="_blank" rel="noreferrer" title="بازکردن منبع" aria-label="بازکردن منبع"><ExternalLink size={14}/></a>
              </div>
            </div>
          ))}
        </div>
      </article>
    )}
    <BankInsights data={data} onRuns={onRuns} onAds={onAds}/>
  </section>;
}
