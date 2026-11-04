import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowUpLeft, BadgeCheck, BarChart3, BriefcaseBusiness,
  Check, ChevronDown, CircleHelp, Copy, Database, Download, ExternalLink, Eye,
  FileSpreadsheet, Filter, Gauge, Globe2, LayoutDashboard, ListFilter, LoaderCircle,
  MapPin, Menu, Moon, MoreHorizontal, Pause, Phone, Play, Plus, Radar, RefreshCw, Search, Settings,
  ShieldCheck, Sparkles, Sun, Target, TimerReset, Users, X, Zap,
} from 'lucide-react';
import type { BuiltInSourceId, Campaign, DashboardData, Lead, Project, Run, SourceCatalogItem, SourceId, TopicCampaignResult } from '../shared/types';
import CloudCaptureView from './CloudCaptureView';
import HistoryControls from './HistoryControls';
import RadarWorkspace from './RadarWorkspace';
import CombinedExportControl from './CombinedExportControl';
import LeadBankCleanup from './LeadBankCleanup';
import BusinessContactsView from './BusinessContactsView';
import DesktopUpdateControl from './DesktopUpdateControl';
import RateLimitControl from './RateLimitControl';
import Overview from './Overview';
import ExtensionSetup from './ExtensionSetup';
import { bankSearchText, filterBankLeads, visibleLeadsCsv, type BankFilters } from '../shared/lead-bank';
import './bank-actions.css';

type View = 'dashboard' | 'business' | 'analytics' | 'projects' | 'leads' | 'captured' | 'runs' | 'exports' | 'settings';
class AuthRequiredError extends Error {}

const sourceLabel: Record<string, string> = {
  auto: 'تشخیص خودکار', divar: 'دیوار', sheypoor: 'شیپور', 'iran-tejarat': 'ایران تجارت',
  niyazban: 'نیازبان', niaz: 'نیاز', generic: 'سایت عمومی', balad: 'بلد', neshan: 'نشان', 'google-maps': 'گوگل مپ', avval: 'کتاب اول',
};
const statusLabel: Record<string, string> = {
  ready: 'آماده', running: 'در حال اجرا', paused: 'متوقف', queued: 'در صف', completed: 'تکمیل‌شده', skipped: 'بررسی دستی',
  partial: 'تکمیل ناقص', failed: 'ناموفق', cancelled: 'لغوشده', new: 'جدید', qualified: 'باارزش', contacted: 'پیگیری‌شده', excluded: 'کنارگذاشته',
};

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...options, headers: { 'content-type': 'application/json', ...options?.headers } });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== '/api/auth/login') throw new AuthRequiredError(payload.error ?? 'ورود لازم است.');
  if (!response.ok) throw new Error(payload.error ?? 'خطا در ارتباط با سرور');
  return payload as T;
}

function faNumber(value: number | string): string {
  return Number(value).toLocaleString('fa-IR');
}

function faDate(value: string | null): string {
  if (!value || !Number.isFinite(new Date(value).getTime())) return '—';
  return new Intl.DateTimeFormat('fa-IR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

const navItems: Array<{ id: View; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'جست‌وجو', icon: Radar },
  { id: 'business', label: 'نقشه‌ها', icon: MapPin },
  { id: 'analytics', label: 'نمای کلی', icon: LayoutDashboard },
  { id: 'projects', label: 'پویش‌های منابع عمومی', icon: Target },
  { id: 'leads', label: 'بانک سرنخ‌ها', icon: Users },
  { id: 'captured', label: 'بانک آگهی‌ها', icon: Database },
  { id: 'runs', label: 'تاریخچه اجرا', icon: Activity },
  { id: 'exports', label: 'خروجی و گزارش', icon: FileSpreadsheet },
  { id: 'settings', label: 'تنظیمات', icon: Settings },
];

export default function App() {
  const [view, setView] = useState<View>('analytics');
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [sources, setSources] = useState<SourceCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [topicModalOpen, setTopicModalOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [globalSearch, setGlobalSearch] = useState('');
  const [selectedCampaignId, setSelectedCampaignId] = useState<number | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [loginPassword, setLoginPassword] = useState('');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    if (typeof window === 'undefined') return 'dark';
    return (localStorage.getItem('lead_radar_theme') as 'dark' | 'light') || 'dark';
  });

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    localStorage.setItem('lead_radar_theme', next);
    document.documentElement.setAttribute('data-theme', next);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'light' ? '#f8fafc' : '#0b0f17');
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  const loadGeneration = useRef(0);

  const loadAll = async (quiet = false) => {
    const generation = ++loadGeneration.current;
    if (!quiet) setLoading(true);
    try {
      const [d, p, l, r, s, c] = await Promise.all([
        api<DashboardData>('/api/dashboard'), api<Project[]>('/api/projects'), api<Lead[]>('/api/leads?limit=100000'), api<Run[]>('/api/runs'), api<SourceCatalogItem[]>('/api/sources'), api<Campaign[]>('/api/campaigns'),
      ]);
      if (generation !== loadGeneration.current) return;
      setDashboard(d); setProjects(p); setLeads(l); setRuns(r); setSources(s); setCampaigns(c);
      setLoadError(''); setRefreshedAt(new Date().toISOString());
    } catch (error) {
      if (generation !== loadGeneration.current) return;
      if (error instanceof AuthRequiredError) setAuthRequired(true);
      else { const message = error instanceof Error ? error.message : 'خطا در دریافت اطلاعات'; setLoadError(message); setToast({ kind: 'error', text: message }); }
    } finally { if (generation === loadGeneration.current) setLoading(false); }
  };

  const refreshStatus = async () => {
    const generation = ++loadGeneration.current;
    try {
      const [d, p, r] = await Promise.all([
        api<DashboardData>('/api/dashboard'),
        api<Project[]>('/api/projects'),
        api<Run[]>('/api/runs'),
      ]);
      if (generation !== loadGeneration.current) return;
      setDashboard(d); setProjects(p); setRuns(r);
      setLoadError(''); setRefreshedAt(new Date().toISOString());
      if (d.stats.totalLeads !== leads.length && (view === 'leads' || view === 'analytics')) {
        const l = await api<Lead[]>('/api/leads?limit=100000');
        if (generation === loadGeneration.current) setLeads(l);
      }
    } catch (error) {
      if (generation !== loadGeneration.current) return;
      if (error instanceof AuthRequiredError) setAuthRequired(true);
      else { const message = error instanceof Error ? error.message : 'خطا در دریافت اطلاعات'; setLoadError(message); }
    }
  };

  useEffect(() => { void loadAll(); }, []);
  useEffect(() => {
    if (authRequired) return;
    const refresh = () => { if (document.visibilityState === 'visible') void refreshStatus(); };
    const active = runs.some(run => run.status === 'running' || run.status === 'queued');
    const timer = window.setInterval(refresh, active ? 3000 : 15000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer);window.removeEventListener('focus', refresh); };
  }, [runs, authRequired, view, leads.length]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const filteredLeads = useMemo(() => {
    const terms = bankSearchText(globalSearch).split(' ').filter(Boolean);
    return leads.filter((lead) => {
      const matchesCampaign = !selectedCampaignId || projects.find((project) => project.id === lead.projectId)?.campaignId === selectedCampaignId;
      const matchesTerm = terms.every(term => bankSearchText(`${lead.title} ${lead.phone} ${lead.city} ${lead.category} ${lead.address ?? ''}`).includes(term));
      return matchesCampaign && matchesTerm;
    });
  }, [leads, projects, selectedCampaignId, globalSearch]);

  const runProject = async (project: Project) => {
    try {
      await api<Run>(`/api/projects/${project.id}/run`, { method: 'POST', body: '{}' });
      setToast({ kind: 'ok', text: `اجرای «${project.name}» شروع شد.` });
      await loadAll(true);
      setView('runs');
    } catch (error) { setToast({ kind: 'error', text: error instanceof Error ? error.message : 'اجرای پروژه ممکن نشد.' }); }
  };

  const updateLead = async (lead: Lead, status: Lead['status']) => {
    try {
      await api(`/api/leads/${lead.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setLeads((items) => items.map((item) => item.id === lead.id ? { ...item, status } : item));
      setToast({ kind: 'ok', text: 'وضعیت سرنخ به‌روزرسانی شد.' });
    } catch (error) { setToast({ kind: 'error', text: error instanceof Error ? error.message : 'خطا در ذخیره' }); }
  };

  const launchCampaign = async (topic: string, city = 'کل ایران', selectedSources?: BuiltInSourceId[],navigate=true) => {
    try {
      const result = await api<TopicCampaignResult>('/api/campaigns/topic', {
        method: 'POST',
        body: JSON.stringify({ topic, city, sources: selectedSources, maxPages: 7, complianceAccepted: true }),
      });
      setTopicModalOpen(false);
      await loadAll(true);
      setSelectedCampaignId(result.campaign.id);
      setToast({ kind: 'ok', text: `پویش «${result.topic}» ثبت شد؛ فقط منابع دارای داده عمومی خودکار بررسی می‌شوند.` });
      if(navigate)setView('projects');
    } catch (error) {
      setToast({ kind: 'error', text: error instanceof Error ? error.message : 'ساخت پویش ممکن نشد.' });
      throw error;
    }
  };

  const retryCampaign = async (campaign: Campaign) => {
    try {
      await api(`/api/campaigns/${campaign.id}/run`, { method: 'POST', body: '{}' });
      await loadAll(true);
      setToast({ kind: 'ok', text: `منابع عمومی «${campaign.topic}» دوباره بررسی شدند.` });
    } catch (error) {
      setToast({ kind: 'error', text: error instanceof Error ? error.message : 'اجرای دوباره ممکن نشد.' });
    }
  };

  const handleNavigate = (next: View) => { setView(next); setSidebarOpen(false); if (next === 'leads' || next === 'analytics') void loadAll(true); };

  const login = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoginBusy(true); setLoginError('');
    try {
      await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ password: loginPassword }) });
      setLoginPassword(''); setAuthRequired(false);
      await loadAll();
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : 'ورود ممکن نشد.');
    } finally { setLoginBusy(false); }
  };

  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST', body: '{}' });
    setDashboard(null); setLeads([]); setProjects([]); setRuns([]); setCampaigns([]); setAuthRequired(true);
  };

  if (authRequired) return <main className="login-page"><form className="login-card" onSubmit={login}>
    <div className="brand-mark"><Radar size={29} /></div><h1>ورود به رادار لید</h1>
    <p>بانک شماره‌ها و فایل‌های خروجی فقط پس از ورود مدیریتی نمایش داده می‌شوند.</p>
    <label htmlFor="panel-password">رمز پنل</label>
    <input id="panel-password" type="password" autoComplete="current-password" value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} required autoFocus />
    {loginError && <span className="login-error"><AlertTriangle size={15} /> {loginError}</span>}
    <button className="primary-button" type="submit" disabled={loginBusy}>{loginBusy ? <LoaderCircle className="spin" size={18} /> : <ShieldCheck size={18} />} ورود امن</button>
    <small>کد تأیید سایت‌های آگهی را اینجا وارد نکنید.</small>
  </form></main>;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-mark"><Radar size={27} strokeWidth={2.4} /></div>
          <div><strong>رادار لید</strong><span>LOCAL WORKSPACE</span></div>
        </div>
        <nav>
          <p className="nav-label">فضای کاری</p>
          {[...navItems].sort((a,b)=>Number(b.id==='analytics')-Number(a.id==='analytics')).map((item) => {
            const Icon = item.icon;
            return <button key={item.id} title={item.label} aria-label={item.label} className={view === item.id ? 'active' : ''} aria-current={view === item.id ? 'page' : undefined} onClick={() => handleNavigate(item.id)}><Icon size={22} /><span>{item.label}</span>{item.id === 'leads' && leads.length > 0 && <em>{faNumber(leads.length)}</em>}</button>;
          })}
        </nav>
        <div className="sidebar-footer">
          <div className="compliance-mini"><Database size={18} /><div><b>نسخهٔ کاملاً محلی</b><span>داده‌ها روی همین دستگاه ذخیره می‌شوند</span></div></div>
          <button className="help-link" onClick={() => void logout()}><ShieldCheck size={18} /> خروج از پنل</button>
          <button className="help-link" onClick={() => handleNavigate('settings')}><CircleHelp size={18} /> راهنمای شروع سریع</button>
        </div>
      </aside>
      {sidebarOpen && <button className="sidebar-backdrop" aria-label="بستن منو" onClick={() => setSidebarOpen(false)} />}

      <main className="main-area">
        <header className="topbar">
          <button className="icon-btn mobile-menu" aria-label="بازکردن منو" onClick={() => setSidebarOpen(true)}><Menu size={21} /></button>
          <form className="searchbox" role="search" onSubmit={event => { event.preventDefault(); handleNavigate('leads'); }}><Search size={19} /><input aria-label="جستجو در بانک سرنخ‌های عمومی" value={globalSearch} onChange={(event) => setGlobalSearch(event.target.value)} placeholder="جستجو در بانک؛ عنوان، شماره یا شهر…" />{globalSearch && <button type="button" className="search-clear" aria-label="پاک‌کردن جستجو" onClick={() => setGlobalSearch('')}><X size={16}/></button>}</form>
          <div className="topbar-actions">
            <div className={`live-pill ${loadError ? 'offline' : ''}`} title={loadError || (refreshedAt ? `آخرین به‌روزرسانی: ${faDate(refreshedAt)}` : 'در حال بررسی ارتباط محلی')}><i />{loadError ? 'ارتباط محلی قطع است' : dashboard ? 'دادهٔ محلی متصل' : 'در حال اتصال…'}</div>
            <button type="button" className="icon-btn theme-toggle" onClick={toggleTheme} title={theme === 'dark' ? 'تغییر به حالت روشن' : 'تغییر به حالت تاریک'} aria-label="تغییر تم رنگی">{theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}</button>
            <button className="icon-btn" disabled={loading} onClick={() => void loadAll()} title="به‌روزرسانی داده‌ها" aria-label="به‌روزرسانی داده‌ها"><RefreshCw size={19} className={loading ? 'spin' : ''} /></button>
            <button className="primary-button" onClick={() => setTopicModalOpen(true)}><Radar size={19} /> پویش موضوعی</button>
          </div>
        </header>

        <section className="workspace">
          <ExtensionSetup/>
          {dashboard && loadError && <div className="stale-data-warning" role="alert"><AlertTriangle size={19}/><span>اطلاعات فعلی مربوط به آخرین اتصال موفق است. {loadError}</span><button className="ghost-button" onClick={()=>void loadAll(true)}>تلاش دوباره</button></div>}
          <div className="workspace-utilities"><span className="workspace-breadcrumb">فضای کاری <span>/</span> <b>{navItems.find(item=>item.id===view)?.label}</b></span><CombinedExportControl/></div>
          {loading && !dashboard ? <LoadingState /> : !dashboard ? <section className="panel app-load-error" role="alert"><AlertTriangle size={30}/><h1>ارتباط با سرویس محلی برقرار نشد</h1><p>{loadError || 'سرویس را اجرا کن و دوباره تلاش کن.'}</p><button className="primary-button" onClick={() => void loadAll()}><RefreshCw size={17}/> تلاش دوباره</button></section> : <>
            {view === 'dashboard' && <RadarWorkspace publicLeads={filteredLeads} campaignId={selectedCampaignId} onPublicSearch={(topic,city)=>launchCampaign(topic,city,['iran-tejarat','niyazban'],false)} onChanged={()=>void loadAll(true)}/>}
            {view === 'business' && <BusinessContactsView />}
            {view === 'analytics' && <Overview data={dashboard} leads={leads} onSearch={()=>handleNavigate('dashboard')} onLeads={()=>handleNavigate('leads')} onRuns={()=>handleNavigate('runs')} onAds={()=>handleNavigate('captured')}/>}
            {view === 'projects' && <CampaignsView campaigns={campaigns} projects={projects} onNew={() => setTopicModalOpen(true)} onAdvanced={() => setModalOpen(true)} onRetry={retryCampaign} onResults={(campaign) => { setSelectedCampaignId(campaign.id); setView('leads'); }} />}
            {view === 'leads' && <LeadsView leads={filteredLeads} projects={projects} campaigns={campaigns} selectedCampaignId={selectedCampaignId} onCampaignChange={setSelectedCampaignId} onUpdate={updateLead} onChanged={()=>void loadAll(true)} onClearSearch={()=>setGlobalSearch('')} globalSearch={globalSearch}/>}
            {view === 'captured' && <CloudCaptureView />}
            {view === 'runs' && <RunsView runs={runs} onRefresh={() => void loadAll(true)} />}
            {view === 'exports' && <ExportsView leads={leads} projects={projects} />}
            {view === 'settings' && <><DesktopUpdateControl/><RateLimitControl onSaved={()=>void loadAll(true)}/><SettingsView /></>}
          </>}
        </section>
      </main>

      {modalOpen && <NewProjectModal onClose={() => setModalOpen(false)} onCreated={async () => { setModalOpen(false); await loadAll(true); setToast({ kind: 'ok', text: 'پروژه با موفقیت ساخته شد.' }); setView('projects'); }} />}
      {topicModalOpen && <TopicCampaignModal sources={sources} onClose={() => setTopicModalOpen(false)} onAdvanced={() => { setTopicModalOpen(false); setModalOpen(true); }} onLaunch={launchCampaign} />}
      {toast && <div className={`toast ${toast.kind}`}><span>{toast.kind === 'ok' ? <Check size={18} /> : <AlertTriangle size={18} />}</span>{toast.text}</div>}
    </div>
  );
}

function PageHead({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description: string; actions?: React.ReactNode }) {
  return <div className="page-head"><div><p>{eyebrow}</p><h1>{title}</h1><span>{description}</span></div>{actions && <div className="page-actions">{actions}</div>}</div>;
}

function Dashboard({ data, campaigns, sources, onLaunch, onAdvanced, onNavigate }: { data: DashboardData; projects: Project[]; campaigns: Campaign[]; sources: SourceCatalogItem[]; onLaunch: (topic: string, city?: string) => Promise<void>; onAdvanced: () => void; onNavigate: (view: View) => void }) {
  const maxDay = Math.max(1, ...data.dailyCounts.map((item) => item.count));
  const sourceTotal = Math.max(1, data.sourceCounts.reduce((sum, item) => sum + item.count, 0));
  const colors = ['#39d6c5', '#6d8cff', '#ffad5a', '#be7aff'];
  const gradient = data.sourceCounts.length ? `conic-gradient(${data.sourceCounts.map((item, index) => {
    const before = data.sourceCounts.slice(0, index).reduce((sum, value) => sum + value.count, 0) / sourceTotal * 100;
    const after = before + item.count / sourceTotal * 100;
    return `${colors[index % colors.length]} ${before}% ${after}%`;
  }).join(',')})` : 'conic-gradient(#1b2940 0 100%)';
  return <>
    <PageHead eyebrow="رادار بازار ایران" title="موضوع بده؛ منابع با ما" description="یک موضوع بنویس تا رادار آن را هم‌زمان در منابع منتخب بازار ایران دنبال کند." actions={<button className="ghost-button" onClick={onAdvanced}><Globe2 size={17} /> لینک اختصاصی</button>} />
    <TopicLauncher sources={sources} onLaunch={onLaunch} />
    {!campaigns.length && <div className="welcome-banner">
      <div className="welcome-icon"><Sparkles size={27} /></div><div><b>اولین پویش آماده است</b><span>فقط موضوع بالا را وارد کن؛ لینک هر منبع و صف اجرا خودکار ساخته می‌شود.</span></div>
    </div>}
    <div className="stats-grid">
      <StatCard label="کل سرنخ‌ها" value={data.stats.totalLeads} detail={`+${faNumber(data.stats.todayLeads)} امروز`} icon={Users} tone="cyan" />
      <StatCard label="شماره یکتا" value={data.stats.uniquePhones} detail="پس از حذف تکراری‌ها" icon={Phone} tone="blue" />
      <StatCard label="پویش‌های عمومی" value={campaigns.length} detail={`${faNumber(campaigns.filter((item) => item.status === 'running' || item.status === 'queued').length)} پویش در جریان`} icon={Target} tone="orange" />
      <StatCard label="میانگین امتیاز" value={data.stats.averageScore} suffix="/۱۰۰" detail="امتیاز قواعدِ تطبیق موضوع" icon={Gauge} tone="purple" />
    </div>
    <div className="dashboard-grid">
      <section className="panel chart-panel">
        <PanelTitle title="روند کشف سرنخ" subtitle="هفت روز اخیر" icon={BarChart3} />
        <div className="bar-chart">
          {data.dailyCounts.map((item) => <div className="bar-column" key={item.day}><span>{item.count ? faNumber(item.count) : ''}</span><div style={{ height: `${Math.max(6, item.count / maxDay * 100)}%` }} /><small>{new Intl.DateTimeFormat('fa-IR', { weekday: 'short' }).format(new Date(`${item.day}T12:00:00`))}</small></div>)}
        </div>
      </section>
      <section className="panel source-panel">
        <PanelTitle title="ترکیب منابع" subtitle="توزیع بانک فعلی" icon={Globe2} />
        <div className="source-content"><div className="donut" style={{ background: gradient }}><div><b>{faNumber(data.stats.totalLeads)}</b><span>سرنخ</span></div></div><div className="legend">
          {data.sourceCounts.length ? data.sourceCounts.map((item, index) => <div key={item.source}><i style={{ background: colors[index % colors.length] }} /><span>{sourceLabel[item.source] ?? item.source}</span><b>{faNumber(item.count)}</b></div>) : <div className="muted">هنوز داده‌ای نیست</div>}
        </div></div>
      </section>
    </div>
    <section className="panel table-panel">
      <PanelTitle title="تازه‌ترین سرنخ‌ها" subtitle="آخرین نتایج ذخیره‌شده" icon={Database} action={<button className="text-button" onClick={() => onNavigate('leads')}>مشاهده همه <ArrowUpLeft size={16} /></button>} />
      <LeadsTable leads={data.recentLeads} compact />
    </section>
    <div className="dashboard-grid lower">
      <section className="panel"><PanelTitle title="اجرای اخیر" subtitle="وضعیت خزنده‌ها" icon={Activity} action={<button className="text-button" onClick={() => onNavigate('runs')}>جزئیات</button>} />
        <div className="run-list">{data.recentRuns.length ? data.recentRuns.map((run) => <RunRow key={run.id} run={run} />) : <EmptyMini text="هنوز اجرایی ثبت نشده است." />}</div>
      </section>
      <section className="panel safety-card"><div className="safety-mark"><ShieldCheck size={30} /></div><h3>خزش مسئولانه، داده تمیز</h3><p>صفحات ممنوع، ورود و کپچا کنار گذاشته می‌شوند. شماره‌ها استاندارد و تکراری‌ها پیش از ذخیره حذف می‌شوند.</p><div className="safety-tags"><span><Check size={14} /> robots.txt</span><span><Check size={14} /> Rate limit</span><span><Check size={14} /> Deduplication</span></div></section>
    </div>
  </>;
}

function TopicLauncher({ sources, onLaunch }: { sources: SourceCatalogItem[]; onLaunch: (topic: string, city?: string) => Promise<void> }) {
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (topic.trim().length < 2) { setError('موضوع را کمی دقیق‌تر بنویس.'); return; }
    setBusy(true); setError('');
    try { await onLaunch(topic.trim()); setTopic(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'ساخت پویش ممکن نشد.'); }
    finally { setBusy(false); }
  };
  return <section className="topic-radar">
    <div className="radar-orbit"><Radar size={34} /><i /><i /></div>
    <div className="topic-copy"><span><Sparkles size={14} /> جست‌وجوی چندمنبعی خودکار</span><h2>دنبال چه مشتری‌ای هستی؟</h2><p>مثلاً «کابینت»، «دستگاه بسته‌بندی» یا «طراحی سایت»</p></div>
    <form className="topic-form" onSubmit={submit}>
      <div className="topic-entry"><Search size={21} /><input autoComplete="off" value={topic} onChange={(event) => { setTopic(event.target.value); setError(''); }} placeholder="موضوع کسب‌وکار را بنویس…" maxLength={80} autoFocus /><button type="submit" disabled={busy}>{busy ? <LoaderCircle className="spin" size={20} /> : <Zap size={20} />} روشن‌کردن رادار</button></div>
      {error && <span className="topic-error"><AlertTriangle size={14} /> {error}</span>}
    <div className="market-sources"><small>منابع:</small>{sources.map((source) => <span className={`market-source source-${source.id}`} key={source.id}><i />{source.label} · {source.capabilityLabel}</span>)}<em><ShieldCheck size={13} /> فقط داده عمومی</em></div>
    </form>
  </section>;
}

function StatCard({ label, value, suffix, detail, icon: Icon, tone }: { label: string; value: number; suffix?: string; detail: string; icon: typeof Users; tone: string }) {
  return <div className={`stat-card ${tone}`}><div className="stat-top"><span>{label}</span><div><Icon size={21} /></div></div><strong>{faNumber(value)} <small>{suffix}</small></strong><p><BadgeCheck size={15} /> {detail}</p></div>;
}

function PanelTitle({ title, subtitle, icon: Icon, action }: { title: string; subtitle: string; icon: typeof Activity; action?: React.ReactNode }) {
  return <div className="panel-title"><div className="panel-title-icon"><Icon size={19} /></div><div><h3>{title}</h3><p>{subtitle}</p></div>{action && <div className="panel-action">{action}</div>}</div>;
}

function CampaignsView({ campaigns, projects, onNew, onAdvanced, onRetry, onResults }: { campaigns: Campaign[]; projects: Project[]; onNew: () => void; onAdvanced: () => void; onRetry: (campaign: Campaign) => void; onResults: (campaign: Campaign) => void }) {
  return <>
    <PageHead eyebrow="جستجوی منابع عمومی" title="پویش‌های موضوعی" description="موضوع، محدوده و گزارش هر پویش؛ آگهی‌های مرورگر و نقشه‌ها مسیر جداگانه در رادار دارند." actions={<><button className="ghost-button" onClick={onAdvanced}><Globe2 size={17} /> لینک اختصاصی</button><button className="primary-button" onClick={onNew}><Radar size={18} /> پویش جدید</button></>} />
    {campaigns.length ? <div className="campaign-grid">{campaigns.map((campaign) => {
      const active = campaign.status === 'running' || campaign.status === 'queued';
      const sourceProjects = projects.filter((project) => project.campaignId === campaign.id);
      return <article className="campaign-card" key={campaign.id}>
        <div className="campaign-card-head"><div className="campaign-topic-icon">{active ? <LoaderCircle className="spin" size={24} /> : <Radar size={24} />}</div><div><span>پویش #{faNumber(campaign.id)}</span><h3>{campaign.topic}</h3></div><em className={`campaign-status ${campaign.status}`}>{statusLabel[campaign.status]}</em></div>
        <div className="campaign-sources">{campaign.sources.map((source) => <span className={`source-${source}`} key={source}><i />{sourceLabel[source]}</span>)}</div>
        <div className="live-source-links"><b><Globe2 size={15} /> مشاهده سایت واقعی:</b>{sourceProjects.map((project) => <a href={project.targetUrl} target="_blank" rel="noreferrer" key={project.id}><span>{sourceLabel[project.source]}</span><small>{project.source === 'divar' || project.source === 'sheypoor' ? 'بررسی دستی در سایت اصلی' : 'داده عمومی · خزش مجاز'}</small><ExternalLink size={14} /></a>)}</div>
        <div className="campaign-metrics"><div><small>نتیجه تجمیعی</small><b>{faNumber(campaign.leadsFound)} <em>سرنخ</em></b></div><div><small>منابع ثبت‌شده</small><b>{faNumber(campaign.projectCount)} <em>سایت</em></b></div><div><small>محدوده</small><b>{campaign.city || 'کل ایران'}</b></div><div><small>زمان ساخت</small><b>{faDate(campaign.createdAt)}</b></div></div>
        <div className="campaign-progress"><div><span>{active ? 'در حال جمع‌آوری از همه منابع…' : 'پردازش منابع پایان یافت'}</span><b>{faNumber(campaign.progress)}٪</b></div><i><span style={{ width: `${campaign.progress}%` }} /></i></div>
        <div className="campaign-actions-row">{!active && <button className="ghost-button" onClick={() => onRetry(campaign)}><RefreshCw size={17} /> اجرای دوباره همه منابع</button>}<button className="ghost-button" onClick={() => onResults(campaign)}><Eye size={17} /> مشاهده همه نتایج</button><a className="primary-button" href={`/api/campaigns/${campaign.id}/export.csv`}><Download size={17} /> خروجی یکجای CSV</a></div>
      </article>;
    })}</div> : <EmptyState icon={Target} title="هنوز پویشی ثبت نشده" text="موضوع و شهر را مشخص کن؛ منابع عمومی بررسی و شماره‌های موجود ذخیره می‌شوند." action="ساخت اولین پویش" onAction={onNew} />}
  </>;
}

function LeadsView({ leads, campaigns, selectedCampaignId, onCampaignChange, onUpdate, onChanged, onClearSearch, globalSearch }: { leads: Lead[]; projects: Project[]; campaigns: Campaign[]; selectedCampaignId: number | null; onCampaignChange: (id: number | null) => void; onUpdate: (lead: Lead, status: Lead['status']) => void; onChanged: () => void; onClearSearch: () => void; globalSearch: string }) {
  const initial: BankFilters = { search: '', source: '', city: '', category: '', status: '', phoneOnly: false, minScore: 0, sort: 'latest' };
  const [filters, setFilters] = useState<BankFilters>(initial);
  const [page, setPage] = useState(1);
  const visible = useMemo(() => filterBankLeads(leads, filters), [leads, filters]);
  const pageCount = Math.max(1, Math.ceil(visible.length / 50));
  const activePage = Math.min(page, pageCount);
  useEffect(() => { setPage(1); }, [filters, selectedCampaignId, globalSearch]);
  const options = (key: 'source' | 'city' | 'category') => Array.from(new Set(leads.map(lead => lead[key]).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fa'));
  const change = (key: keyof BankFilters, value: string | boolean | number) => setFilters(current => ({ ...current, [key]: value }));
  const reset = () => { setFilters(initial); onCampaignChange(null); onClearSearch(); };
  const hasFilters = Boolean(globalSearch.trim()) || selectedCampaignId !== null || Object.entries(filters).some(([key, value]) => value !== initial[key as keyof BankFilters]);
  const exportQuery = new URLSearchParams({ source: filters.source, city: filters.city, category: filters.category, status: filters.status, search: `${globalSearch} ${filters.search}`.trim(), minScore: String(filters.minScore), phoneOnly: filters.phoneOnly ? '1' : '0', sort: filters.sort });
  if (selectedCampaignId) exportQuery.set('campaignId', String(selectedCampaignId));
  const phones = new Set(visible.map(lead => lead.phone).filter(Boolean)).size;
  const downloadVisible = () => {
    const url = URL.createObjectURL(new Blob([visibleLeadsCsv(visible)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `lead-radar-filtered-${new Date().toISOString().slice(0, 10)}.csv`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };
  return <>
    <PageHead eyebrow="تماس‌های ثبت‌شده · روی دستگاه شما" title="بانک سرنخ‌ها" description="شمارهٔ کامل، منبع اصلی و وضعیت پیگیری در یک جا؛ این بانک از جزئیاتِ بدون شمارهٔ آگهی‌ها جداست." actions={<><button className="ghost-button" disabled={!visible.length} onClick={downloadVisible}><Download size={17} /> CSV همین نتایج</button><a className="primary-button" href={`/api/export.xlsx?${exportQuery}`}><FileSpreadsheet size={18}/> اکسل نتایج فیلترشده</a></>} />
    <div className="bank-overview"><div><Phone size={19}/><span>شمارهٔ یکتا<b>{faNumber(phones)}</b></span></div><div><Database size={19}/><span>نتیجهٔ نمایش‌داده‌شده<b>{faNumber(visible.length)}</b></span></div><div><BadgeCheck size={19}/><span>باارزش در این فیلتر<b>{faNumber(visible.filter(lead => lead.status === 'qualified').length)}</b></span></div></div>
    <section className="panel bank-filter-panel" aria-label="فیلتر بانک سرنخ‌ها"><div className="bank-filter-heading"><strong><ListFilter size={18}/> جستجو و فیلتر</strong>{hasFilters && <button className="text-button" onClick={reset}><X size={15}/> پاک‌کردن فیلترها</button>}</div>
      <div className="bank-filter-grid"><label className="bank-search"><span>عنوان، شماره یا دسته</span><div><Search size={17}/><input value={filters.search} onChange={event => change('search', event.target.value)} placeholder="مثلاً کیف تهران یا ۰۹۱۲…"/></div></label>
        <label><span>پویش</span><select value={selectedCampaignId ?? ''} onChange={event => onCampaignChange(event.target.value ? Number(event.target.value) : null)}><option value="">همهٔ پویش‌ها</option>{campaigns.map(campaign => <option value={campaign.id} key={campaign.id}>{campaign.topic}</option>)}</select></label>
        <label><span>منبع</span><select value={filters.source} onChange={event => change('source', event.target.value)}><option value="">همهٔ منابع</option>{options('source').map(value => <option value={value} key={value}>{sourceLabel[value] ?? value}</option>)}</select></label>
        <label><span>شهر</span><select value={filters.city} onChange={event => change('city', event.target.value)}><option value="">همهٔ شهرها</option>{options('city').map(value => <option value={value} key={value}>{value}</option>)}</select></label>
        <label><span>دسته‌بندی</span><select value={filters.category} onChange={event => change('category', event.target.value)}><option value="">همهٔ دسته‌ها</option>{options('category').map(value => <option value={value} key={value}>{value}</option>)}</select></label>
        <label><span>وضعیت پیگیری</span><select value={filters.status} onChange={event => change('status', event.target.value)}><option value="">همهٔ وضعیت‌ها</option><option value="new">جدید</option><option value="qualified">باارزش</option><option value="contacted">پیگیری‌شده</option><option value="excluded">کنارگذاشته</option></select></label>
        <label><span>حداقل امتیاز</span><select value={filters.minScore} onChange={event => change('minScore', Number(event.target.value))}><option value="0">بدون محدودیت</option><option value="50">۵۰ از ۱۰۰</option><option value="70">۷۰ از ۱۰۰</option><option value="90">۹۰ از ۱۰۰</option></select></label>
        <label><span>مرتب‌سازی</span><select value={filters.sort} onChange={event => change('sort', event.target.value)}><option value="latest">تازه‌ترین</option><option value="score">بالاترین امتیاز</option><option value="title">عنوان کسب‌وکار</option></select></label>
      </div><div className="bank-filter-footer"><label><input type="checkbox" checked={filters.phoneOnly} onChange={event => change('phoneOnly', event.target.checked)}/> فقط تماس‌های دارای شماره</label><span>{faNumber(visible.length)} از {faNumber(leads.length)} نتیجهٔ بارگیری‌شده</span></div>
    </section>
    <section className="panel table-panel bank-table-panel">{visible.length ? <><LeadsTable leads={visible.slice((activePage - 1) * 50, activePage * 50)} onUpdate={onUpdate} /><div className="bank-pagination"><span>صفحهٔ {faNumber(activePage)} از {faNumber(pageCount)} · حداکثر ۵۰ ردیف در صفحه</span><div><button className="ghost-button" disabled={activePage <= 1} onClick={() => setPage(activePage - 1)}>قبلی</button><button className="ghost-button" disabled={activePage >= pageCount} onClick={() => setPage(activePage + 1)}>بعدی</button></div></div></> : <EmptyState icon={Search} title={hasFilters ? 'نتیجه‌ای با این فیلترها پیدا نشد' : 'بانک تماس هنوز خالی است'} text={hasFilters ? 'فیلترها را تغییر بده یا پاک کن؛ داده‌های قبلی حذف نشده‌اند.' : 'از رادار یا کسب‌وکارهای نقشه شروع کن. فقط شمارهٔ واقعیِ ثبت‌شده اینجا نشان داده می‌شود.'} action={hasFilters ? 'پاک‌کردن فیلترها' : undefined} onAction={reset}/>}</section>
    <LeadBankCleanup onChanged={onChanged}/>
  </>;
}

function LeadsTable({ leads, compact = false, onUpdate }: { leads: Lead[]; compact?: boolean; onUpdate?: (lead: Lead, status: Lead['status']) => void }) {
  const [copied, setCopied] = useState<number | null>(null);
  const [copyError, setCopyError] = useState('');
  useEffect(() => { if (copied === null) return; const timer = window.setTimeout(() => setCopied(null), 2_000); return () => window.clearTimeout(timer); }, [copied]);
  const copyPhone = async (lead: Lead) => {
    try { await navigator.clipboard.writeText(lead.phone); setCopied(lead.id); setCopyError(''); }
    catch { setCopyError('اجازهٔ کپی داده نشد؛ شماره را انتخاب و کپی کن.'); }
  };
  if (!leads.length) return <EmptyMini text="هنوز سرنخی برای نمایش وجود ندارد." />;
  return <>{copyError && <div className="bank-inline-message" role="alert">{copyError}</div>}<span className="sr-only" role="status">{copied !== null ? 'شماره کپی شد.' : ''}</span><div className={`table-scroll ${compact ? '' : 'bank-responsive-table'}`}><table><thead><tr><th>کسب‌وکار / عنوان</th><th>شمارهٔ ثبت‌شده</th><th>موقعیت</th><th>منبع و زمان ثبت</th><th>امتیاز</th>{!compact && <th>پیگیری</th>}<th>مرجع</th></tr></thead><tbody>{leads.map(lead => <tr key={lead.id}>
    <td data-label="عنوان"><div className="lead-title"><div>{lead.title.slice(0, 1)}</div><span><b title={lead.title}>{lead.title}</b><small>{lead.category || 'دسته ثبت نشده'}{lead.isBusiness && ' · کسب‌وکار'}</small>{!compact && lead.address && <small className="lead-address" title={lead.address}>{lead.address}</small>}</span></div></td>
    <td data-label="شماره"><div className={`phone-cell ${lead.phone ? 'registered' : 'missing'}`}>{lead.phone ? <><a href={`tel:${lead.phone}`} dir="ltr">{lead.phone}</a><button onClick={() => void copyPhone(lead)} aria-label={`کپی شمارهٔ ${lead.title}`} title={copied === lead.id ? 'کپی شد' : 'کپی شماره'}>{copied === lead.id ? <Check size={16}/> : <Copy size={16}/>}</button>{lead.phone.startsWith('09') && <a href={`https://wa.me/98${lead.phone.slice(1)}`} target="_blank" rel="noreferrer" className="whatsapp-quick-link" title="گفتگو در واتساپ">واتساپ</a>}</> : <span>شماره ثبت نشده</span>}</div>{!compact && <small className="phone-provenance">{lead.contactBasis === 'public-business' ? 'تماس عمومی کسب‌وکار' : lead.contactBasis === 'direct-consent' ? 'تماس دارای رضایت' : lead.phone ? 'منتشرشده در منبع عمومی' : 'فقط اطلاعات اولیه'}</small>}</td>
    <td data-label="شهر"><span className="lead-city">{lead.city || 'شهر ثبت نشده'}</span></td><td data-label="منبع"><span className="source-badge">{sourceLabel[lead.source] ?? lead.source}</span>{!compact && <small className="lead-registered-at">{faDate(lead.verifiedAt || lead.discoveredAt)}</small>}</td>
    <td data-label="امتیاز"><div className="score"><span style={{ '--score': `${Math.max(0, Math.min(100, lead.score))}%` } as React.CSSProperties}><i /></span><b>{faNumber(lead.score)}</b></div></td>
    {!compact && <td data-label="پیگیری"><select aria-label={`وضعیت پیگیری ${lead.title}`} className={`status-select ${lead.status}`} value={lead.status} onChange={event => onUpdate?.(lead, event.target.value as Lead['status'])}><option value="new">جدید</option><option value="qualified">باارزش</option><option value="contacted">پیگیری‌شده</option><option value="excluded">کنارگذاشته</option></select></td>}
    <td data-label="مرجع"><a className="source-view-link" href={lead.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> صفحهٔ اصلی</a>{!compact && lead.website && <a className="business-website" href={lead.website} target="_blank" rel="noreferrer">وب‌سایت کسب‌وکار <ArrowUpLeft size={12}/></a>}</td>
  </tr>)}</tbody></table></div></>;
}

function RunsView({ runs, onRefresh }: { runs: Run[]; onRefresh: () => void }) {
  const [selectedId, setSelectedId] = useState('');
  const [search,setSearch]=useState('');
  const [status,setStatus]=useState('');
  const visibleRuns=runs.filter(run=>(!status||run.status===status)&&bankSearchText(`${run.projectName} ${run.message} ${run.id}`).includes(bankSearchText(search)));
  const selected = runs.find(run => String(run.id) === selectedId);
  return <>
    <PageHead eyebrow="مانیتورینگ" title="تاریخچه اجرا" description="پیشرفت زنده، تعداد صفحات و نتیجه هر اجرای خزنده." actions={<button className="ghost-button" onClick={onRefresh}><RefreshCw size={17} /> به‌روزرسانی</button>} />
    <div className="run-history-filters"><input aria-label="جست‌وجوی تاریخچه اجرا" placeholder="نام پویش، پیام یا شمارهٔ اجرا…" value={search} onChange={event=>setSearch(event.target.value)}/><select aria-label="فیلتر وضعیت اجرا" value={status} onChange={event=>setStatus(event.target.value)}><option value="">همهٔ وضعیت‌ها</option>{['running','queued','completed','failed','cancelled','skipped'].map(value=><option key={value} value={value}>{statusLabel[value]}</option>)}</select><span>{faNumber(visibleRuns.length)} از {faNumber(runs.length)} اجرای بارگیری‌شده</span></div>
    <section className="panel history-panel"><label>انتخاب اجرا برای حذف<select aria-label="انتخاب اجرا برای حذف" value={selectedId} onChange={event => setSelectedId(event.target.value)}><option value="">یک اجرا را انتخاب کن</option>{runs.map(run => <option value={run.id} key={run.id}>{run.projectName} · #{faNumber(run.id)} · {statusLabel[run.status]}</option>)}</select></label><HistoryControls path="/api/runs" selectedId={selected?.id} selectedStatus={selected?.status} refreshKey={runs.map(run => `${run.id}:${run.status}`).join(',')} onChanged={() => { setSelectedId(''); onRefresh(); }} /></section>
    <section className="panel run-history">{visibleRuns.length ? visibleRuns.map((run) => <div className="run-history-row" key={run.id}>
      <div className={`run-state ${run.status}`}>{run.status === 'running' ? <LoaderCircle className="spin" /> : run.status === 'completed' ? <Check /> : run.status === 'failed' ? <AlertTriangle /> : <TimerReset />}</div>
      <div className="run-main"><div><b>{run.projectName}</b><span>اجرای #{faNumber(run.id)} • {faDate(run.startedAt)}</span></div><p>{run.message}</p><div className="progress"><i style={{ width: `${run.progress}%` }} /></div></div>
      <div className="run-numbers"><span><b>{faNumber(run.pagesScanned)}</b> صفحه</span><span><b>{faNumber(run.leadsFound)}</b> سرنخ</span><span><b>{faNumber(run.duplicatesSkipped)}</b> تکراری</span></div>
      <span className={`status-pill ${run.status}`}>{statusLabel[run.status]}</span>
    </div>) : <EmptyState icon={Activity} title={runs.length?'اجرایی با این فیلتر پیدا نشد':'تاریخچه خالی است'} text={runs.length?'متن جست‌وجو یا فیلتر وضعیت را تغییر بده.':'بعد از اجرای یک پروژه، گزارش لحظه‌ای آن اینجا نمایش داده می‌شود.'} />}</section>
  </>;
}

function RunRow({ run }: { run: Run }) {
  return <div className="run-row"><div className={`run-icon ${run.status}`}>{run.status === 'running' ? <LoaderCircle className="spin" size={18} /> : run.status === 'completed' ? <Check size={18} /> : <Pause size={18} />}</div><div><b>{run.projectName}</b><span>{run.message}</span></div><div className="mini-progress"><i style={{ width: `${run.progress}%` }} /></div><strong>{faNumber(run.progress)}٪</strong></div>;
}

function ExportsView({ leads, projects }: { leads: Lead[]; projects: Project[] }) {
  return <>
    <PageHead eyebrow="تحویل دادهٔ واقعی" title="خروجی و گزارش" description="اکسل کلی از همهٔ بانک‌های محلی در بالای صفحه در دسترس است. خروجی فیلترشده را از بانک سرنخ‌ها بگیر." />
    <div className="export-grid"><section className="panel export-card"><div className="export-icon csv"><FileSpreadsheet size={28} /></div><h3>بانک تماس‌های عمومی</h3><p>شماره‌ها به‌صورت متن ذخیره می‌شوند تا صفر اول در اکسل حفظ شود. دسته، نشانی، لینک منبع و زمان تأییدِ موجود هم در XLSX می‌آیند.</p><div className="export-facts"><span>{faNumber(leads.length)} ردیف محلی</span><span>شمارهٔ کامل</span><span>فارسی و راست‌به‌چپ</span></div><div className="page-actions"><a href="/api/export.xlsx" className="primary-button anchor-button"><Download size={18} /> اکسل بانک عمومی</a><a href="/api/export.csv" className="ghost-button anchor-button">CSV ساده</a></div></section>
      <section className="panel export-summary"><PanelTitle title="خلاصهٔ بانک عمومی" subtitle="شامل مخاطبان نقشهٔ ثبت‌شده" icon={Database} /><div className="summary-list"><div><span>تعداد ردیف‌های بارگیری‌شده</span><b>{faNumber(leads.length)}</b></div><div><span>شماره‌های یکتا</span><b>{faNumber(new Set(leads.map(lead => lead.phone).filter(Boolean)).size)}</b></div><div><span>امتیاز ۷۰ و بیشتر</span><b>{faNumber(leads.filter(lead => lead.score >= 70).length)}</b></div><div><span>پروژه‌ها</span><b>{faNumber(projects.length)}</b></div></div><p className="export-explanation">ردیف بدون شماره، مخاطب آمادهٔ تماس نیست. فایل کلی ممکن است جزئیات آگهی‌های بدون شماره را هم داشته باشد؛ ستون شماره وضعیت واقعی را نشان می‌دهد.</p></section></div>
  </>;
}

function SettingsView() {
  const [extensionVersion, setExtensionVersion] = useState('');
  useEffect(() => { let live = true; void fetch('/lead-radar-extension.json').then(response => response.ok ? response.json() : null).then(data => { if (live && typeof data?.version === 'string') setExtensionVersion(data.version); }).catch(() => {}); return () => { live = false; }; }, []);
  return <>
    <PageHead eyebrow="نسخهٔ محلی" title="راهنما و تنظیمات" description="پنل، پایگاه داده و فایل‌ها روی همین دستگاه هستند؛ این نسخه به Vercel یا فضای ابری وابسته نیست." />
    <div className="settings-grid"><section className="panel settings-section"><PanelTitle title="شروع در ۳ قدم" subtitle="در همان Chrome دارای افزونه" icon={Radar} /><ol className="setup-steps"><li><span>۱</span><div><b>افزونه را نصب یا تازه‌سازی کن</b><p>ZIP را استخراج کن؛ در chrome://extensions حالت Developer mode و Load unpacked را انتخاب کن. برای به‌روزرسانی، فایل‌ها را جایگزین و Reload بزن.</p><a className="ghost-button" href="/lead-radar-extension.zip"><Download size={16}/> دریافت افزونه {extensionVersion && <small dir="ltr">v{extensionVersion}</small>}</a></div></li><li><span>۲</span><div><b>پنل را در همان Chrome باز کن</b><p>اتصال افزونه را در رادار یکپارچه بررسی کن. نشست دیوار و شیپور در مرورگر خودت می‌ماند؛ کد پیامکی را فقط در سایت اصلی وارد کن.</p></div></li><li><span>۳</span><div><b>موضوع بده؛ شمارهٔ ثبت‌شده را بررسی کن</b><p>جزئیات آگهی و شماره دو چیز متفاوت‌اند. تماس منتخبِ کسب‌وکار یا دارای رضایت از دکمهٔ تماس ذخیره می‌شود؛ شمارهٔ ناموجود ساخته نمی‌شود.</p></div></li></ol></section>
      <section className="panel settings-section"><PanelTitle title="کپچا و اعلان" subtitle="حل دستی، ادامه از همان نقطه" icon={AlertTriangle} /><div className="settings-note"><b>ابتدا «فعال‌کردن اعلان» و تست صدا را بزن.</b><p>در رادار، اجازهٔ اعلان مرورگر را بده و صدای سیستم را روشن نگه دار. وقتی کپچا دیده شود، همان سایت متوقف می‌شود؛ اعلان و صدا برای مراجعه به آن صفحه هستند.</p><p>پنل باید باز و دستگاه بیدار باشد. مرورگر بسته، حالت بی‌صدا یا محدودیت اعلان سیستم می‌تواند هشدار را متوقف کند.</p></div><div className="info-line"><span>کد تأیید و نشست سایت‌ها</span><b>فقط در مرورگر</b></div><div className="info-line"><span>پایگاه دادهٔ پنل</span><b dir="ltr">SQLite · local</b></div><div className="info-line"><span>تکراری‌ها</span><b>بررسی پیش از ذخیره</b></div></section></div>
    <div className="settings-grid settings-bottom"><section className="panel settings-section"><PanelTitle title="حفاظت داده و پشتیبان" subtitle="فایل پشتیبان را جای امن نگه دار" icon={Database}/><p className="settings-description">این فایل شامل بانک پنل محلی و داده‌های ثبت‌شدهٔ آن است؛ نشست‌های ورود Chrome و پایگاه جداگانهٔ همراه را شامل نمی‌شود. چون شماره‌ها در آن وجود دارند، آن را عمومی منتشر نکن.</p><a className="primary-button" href="/api/backup.sqlite"><Download size={17}/> دانلود پشتیبان پنل</a><p className="settings-description">حذف بانک و تاریخچه تأیید جداگانه دارد. عبارت «من تایید میکنم» برای پاک‌سازی کلی لازم است و آخرین پاک‌سازی بانک عمومی قابل بازیابی است.</p></section><section className="panel settings-section"><PanelTitle title="تنظیمات ثابتِ محافظتی" subtitle="نشانگر وضعیت؛ کلید قابل تغییر نیست" icon={ShieldCheck}/>{[['محدودیت سرعت', 'برای کاهش فشار روی منبع و توقف روی محدودیت دسترسی.'], ['توقف روی کپچا یا ورود لازم', 'بدون حل خودکار کپچا؛ ادامه پس از اقدام انسان.'], ['منابع عمومی با robots.txt', 'خزندهٔ صفحات عمومی قوانین دسترسی منبع را بررسی می‌کند.']].map(([title, text]) => <div className="setting-row" key={title}><div><b>{title}</b><span>{text}</span></div><span className="setting-enabled"><Check size={14}/> فعال</span></div>)}</section></div>
  </>;
}

function TopicCampaignModal({ sources, onClose, onAdvanced, onLaunch }: { sources: SourceCatalogItem[]; onClose: () => void; onAdvanced: () => void; onLaunch: (topic: string, city?: string) => Promise<void> }) {
  const [topic, setTopic] = useState('');
  const [city, setCity] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    if (topic.trim().length < 2) { setError('موضوع را کمی دقیق‌تر بنویس.'); return; }
    setSaving(true);
    try { await onLaunch(topic.trim(), city.trim() || 'کل ایران'); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'ساخت پویش ممکن نشد.'); }
    finally { setSaving(false); }
  };
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form className="modal topic-modal" onSubmit={submit}>
    <div className="modal-head"><div><span><Radar size={22} /></span><div><h2>جستجوی منابع عمومی</h2><p>موضوع، شهر و خروجی واقعیِ منابع عمومی.</p></div></div><button type="button" onClick={onClose} aria-label="بستن پویش جدید"><X size={21} /></button></div>
    <div className="form-body">
      {error && <div className="form-error"><AlertTriangle size={17} />{error}</div>}
      <label className="topic-modal-input"><span>موضوع مشتری‌یابی <em>*</em></span><div><Search size={21} /><input required autoFocus minLength={2} maxLength={80} value={topic} onChange={(event) => setTopic(event.target.value)} placeholder="مثلاً دستگاه بسته‌بندی" /></div><small>همین یک فیلد کافی است؛ بقیه گزینه‌ها آماده‌اند.</small></label>
      <label><span>شهر هدف</span><input maxLength={80} value={city} onChange={event => setCity(event.target.value)} placeholder="خالی = کل ایران؛ مثلاً تهران"/><small>در منابعی که شهر پشتیبانی می‌شود، لینک جستجو با این محدوده ساخته می‌شود.</small></label>
      <div className="auto-discovery-card"><div><Globe2 size={22} /><span><b>منابع بازار ایران</b><small>شماره‌های منتشرشدهٔ عمومی بررسی می‌شوند؛ دیوار و شیپور در بخش رادار با افزونه اجرا می‌شوند.</small></span></div><div className="auto-source-row">{sources.map(source => <span className={`source-${source.id}`} key={source.id}><i />{source.label} · {source.capabilityLabel}</span>)}</div></div>
      <div className="campaign-policy"><ShieldCheck size={18} /><p>با شروع پویش، استفاده مسئولانه را می‌پذیری: فقط اطلاعات تماسِ عمومی ذخیره می‌شود و ورود، کپچا یا شماره محافظت‌شده دور زده نمی‌شود.</p></div>
    </div>
    <div className="modal-actions campaign-actions"><button type="button" className="text-button" onClick={onAdvanced}>لینک اختصاصی دارم</button><button type="submit" className="primary-button" disabled={saving}>{saving ? <><LoaderCircle className="spin" size={18} /> در حال ساخت…</> : <><Radar size={18} /> شروع جستجوی عمومی</>}</button></div>
  </form></div>;
}

function NewProjectModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({ name: '', targetUrl: '', source: 'auto' as SourceId, city: '', keywords: '', maxPages: 25, delayMs: 5_000, complianceAccepted: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const update = (key: keyof typeof form, value: string | number | boolean) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setSaving(true); setError('');
    try { await api('/api/projects', { method: 'POST', body: JSON.stringify(form) }); await onCreated(); }
    catch (err) { setError(err instanceof Error ? err.message : 'ساخت پروژه ممکن نشد.'); }
    finally { setSaving(false); }
  };
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form className="modal" onSubmit={submit}>
    <div className="modal-head"><div><span><Radar size={21} /></span><div><h2>پروژه اسکن جدید</h2><p>لینک هدف و محدوده جستجو را مشخص کن.</p></div></div><button type="button" onClick={onClose}><X size={21} /></button></div>
    <div className="form-body">
      {error && <div className="form-error"><AlertTriangle size={17} />{error}</div>}
      <label><span>نام پروژه <em>*</em></span><input required minLength={3} maxLength={100} value={form.name} onChange={(e) => update('name', e.target.value)} placeholder="مثلاً: خدمات صنعتی تهران" /></label>
      <label><span>لینک هدف <em>*</em></span><div className="input-icon"><Globe2 size={17} /><input required dir="ltr" type="url" value={form.targetUrl} onChange={(e) => update('targetUrl', e.target.value)} placeholder="https://example.com/category/..." /></div><small>صفحه دسته‌بندی، جستجو یا آگهی عمومی را وارد کن.</small></label>
      <div className="form-row"><label><span>منبع</span><div className="select-wrap"><select value={form.source} onChange={(e) => update('source', e.target.value)}><option value="auto">تشخیص خودکار</option><option value="divar">دیوار</option><option value="sheypoor">شیپور</option><option value="iran-tejarat">ایران تجارت</option><option value="niyazban">نیازبان</option><option value="generic">سایت عمومی</option></select><ChevronDown size={16} /></div></label><label><span>شهر هدف</span><input value={form.city} onChange={(e) => update('city', e.target.value)} placeholder="مثلاً تهران" /></label></div>
      <label><span>کلیدواژه‌ها</span><input value={form.keywords} onChange={(e) => update('keywords', e.target.value)} placeholder="کابینت، بازسازی، تولید" /><small>با ویرگول جدا کن؛ برای امتیازدهی کیفیت استفاده می‌شود.</small></label>
      <div className="form-row"><label><span>حداکثر صفحات</span><input type="number" min="1" max="100" value={form.maxPages} onChange={(e) => update('maxPages', Number(e.target.value))} /></label><label><span>حداقل فاصله درخواست (ms)</span><input type="number" min="1000" max="60000" step="1000" value={form.delayMs} onChange={(e) => update('delayMs', Number(e.target.value))} /><small>تاخیر بین درخواست‌ها برای احترام به سرور هدف.</small></label></div>
      <label className="check-label"><input type="checkbox" checked={form.complianceAccepted} onChange={(e) => update('complianceAccepted', e.target.checked)} /><span><Check size={14} /></span><p>تأیید می‌کنم فقط اطلاعات تماس عمومی و مجاز را برای ارتباط مسئولانه جمع‌آوری می‌کنم و قوانین منبع را رعایت خواهم کرد.</p></label>
    </div>
    <div className="modal-actions"><button type="button" className="ghost-button" onClick={onClose}>انصراف</button><button type="submit" className="primary-button" disabled={saving}>{saving ? <><LoaderCircle className="spin" size={18} /> در حال ساخت…</> : <><Sparkles size={18} /> ساخت پروژه</>}</button></div>
  </form></div>;
}

function EmptyState({ icon: Icon, title, text, action, onAction }: { icon: typeof Target; title: string; text: string; action?: string; onAction?: () => void }) {
  return <div className="empty-state"><div><Icon size={30} /></div><h3>{title}</h3><p>{text}</p>{action && <button className="primary-button" onClick={onAction}><Plus size={17} />{action}</button>}</div>;
}
function EmptyMini({ text }: { text: string }) { return <div className="empty-mini"><Database size={22} /><span>{text}</span></div>; }
function LoadingState() { return <div className="loading-state"><div className="radar-loader"><i /><i /><Radar /></div><b>در حال آماده‌سازی رادار…</b></div>; }
