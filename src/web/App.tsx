import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowUpLeft, Check, ChevronDown, CircleHelp, Clock, Command, Copy,
  Database, Download, DownloadCloud, ExternalLink, Eye, FileSpreadsheet, Globe2, Kanban, KeyRound, LayoutDashboard,
  ListFilter, LoaderCircle, MapPin, Menu, MessageCircle, Moon, Phone, Plus, Radar, RefreshCw, Search, Send, Settings,
  ShieldCheck, Sliders, Sparkles, Star, Sun, Table2, Target, TimerReset, Trash2, Users, X,
} from 'lucide-react';
import type { BuiltInSourceId, Campaign, DashboardData, Lead, Project, RateLimitConfig, Run, SourceCatalogItem, SourceId, TopicCampaignResult } from '../shared/types';
import { APP_VERSION } from '../shared/app-version';
import { normalizeIranMobile, type OutreachRecipientInput } from '../shared/outreach';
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
import OutreachView from './OutreachView';
import ErrorBoundary from './ErrorBoundary';
import { registerApiHandlers } from './api-client';
import { safeHttpUrl, safeTelHref } from './url-safety';
import { useSmartPoll } from './useSmartPoll';
import { LicenseGateScreen, LicenseSettingsCard, type LicenseSnapshot } from './LicenseGateView';
import TrustCenterView from './TrustCenterView';
import TrialBanner from './TrialBanner';
import SourceHealthBanner from './SourceHealthBanner';
import SystemHealthView from './SystemHealthView';
import UpgradeModal, { type UpgradeContext } from './UpgradeModal';
import GuidedSetupModal from './GuidedSetupModal';
import OnboardingWizard from './OnboardingWizard';
import HelpCenterView from './HelpCenterView';
import { getDesktopBridgeStatus, type DesktopBridgeStatus } from './browser-bridge';
import { bankSearchText, filterBankLeads, visibleLeadsCsv, type BankFilters } from '../shared/lead-bank';
import { iranPhoneAreaInfo } from '../shared/iran-geography';
import './bank-actions.css';

type View = 'dashboard' | 'business' | 'analytics' | 'projects' | 'leads' | 'captured' | 'outreach' | 'ratelimit' | 'runs' | 'exports' | 'health' | 'trust' | 'help' | 'settings';
class AuthRequiredError extends Error {}
class LicenseRequiredError extends Error {
  license: LicenseSnapshot | null;
  constructor(message: string, license: LicenseSnapshot | null = null) {
    super(message);
    this.license = license;
  }
}

const sourceLabel: Record<string, string> = {
  auto: 'تشخیص خودکار', divar: 'دیوار', sheypoor: 'شیپور', 'iran-tejarat': 'ایران تجارت',
  niyazban: 'نیازبان', niaz: 'نیاز', generic: 'سایت عمومی', balad: 'بلد', neshan: 'نشان', 'google-maps': 'گوگل مپ', avval: 'کتاب اول', manual: 'ثبت دستی',
};
const statusLabel: Record<string, string> = {
  ready: 'آماده', running: 'در حال اجرا', paused: 'متوقف', queued: 'در صف', completed: 'تکمیل‌شده', skipped: 'بررسی دستی',
  partial: 'تکمیل ناقص', failed: 'ناموفق', cancelled: 'لغوشده', new: 'جدید', qualified: 'باارزش', contacted: 'پیگیری‌شده', excluded: 'کنارگذاشته',
};

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...options, headers: { 'content-type': 'application/json', ...options?.headers } });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 402 || payload.code === 'LICENSE_REQUIRED') {
    throw new LicenseRequiredError(payload.error ?? 'لایسنس معتبر لازم است.', payload.license ?? null);
  }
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

type NavGroup = { title: string; items: Array<{ id: View; label: string; icon: typeof LayoutDashboard }> };
const navGroups: NavGroup[] = [
  {
    title: 'کشف و استخراج',
    items: [
      { id: 'analytics', label: 'نمای کلی', icon: LayoutDashboard },
      { id: 'dashboard', label: 'جست‌وجو', icon: Radar },
      { id: 'business', label: 'نقشه‌ها', icon: MapPin },
      { id: 'projects', label: 'پویش‌های منابع عمومی', icon: Target },
    ],
  },
  {
    title: 'بانک داده و CRM',
    items: [
      { id: 'leads', label: 'بانک سرنخ‌ها', icon: Users },
      { id: 'captured', label: 'بانک آگهی‌ها', icon: Database },
      { id: 'outreach', label: 'پیام‌رسان و ارسال', icon: MessageCircle },
    ],
  },
  {
    title: 'پایش و تنظیمات',
    items: [
      { id: 'ratelimit', label: 'کنترل ریت‌لیمیت', icon: Sliders },
      { id: 'runs', label: 'تاریخچه اجرا', icon: Activity },
      { id: 'exports', label: 'خروجی و گزارش', icon: FileSpreadsheet },
      { id: 'health', label: 'سلامت سیستم و پشتیبانی', icon: Activity },
      { id: 'trust', label: 'حریم خصوصی و اعتماد', icon: ShieldCheck },
      { id: 'help', label: 'مرکز راهنما و آموزش', icon: CircleHelp },
      { id: 'settings', label: 'تنظیمات', icon: Settings },
    ],
  },
];
const navItems = navGroups.flatMap(g => g.items);

const VALID_VIEWS = new Set<View>(['dashboard', 'business', 'analytics', 'projects', 'leads', 'captured', 'outreach', 'ratelimit', 'runs', 'exports', 'health', 'trust', 'help', 'settings']);
function readInitialView(): View {
  try {
    const hash = window.location.hash.replace(/^#\/?/, '').trim() as View;
    if (VALID_VIEWS.has(hash)) return hash;
  } catch { /* ignore */ }
  return 'analytics';
}

export default function App() {
  const [view, setView] = useState<View>(readInitialView);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [sources, setSources] = useState<SourceCatalogItem[]>([]);
  const [rateLimit, setRateLimit] = useState<RateLimitConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [topicModalOpen, setTopicModalOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [globalSearch, setGlobalSearch] = useState('');
  const [selectedCampaignId, setSelectedCampaignId] = useState<number | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [licenseRequired, setLicenseRequired] = useState<LicenseSnapshot | null>(null);
  const [licenseLocked, setLicenseLocked] = useState(false);
  const [licenseInfo, setLicenseInfo] = useState<LicenseSnapshot | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeContext, setUpgradeContext] = useState<UpgradeContext>({});
  const [guidedSetupOpen, setGuidedSetupOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('setup') === 'guided';
  });
  const [wizardOpen, setWizardOpen] = useState(false);
  const clearDemoData = async () => {
    try {
      const res = await api<{ deletedLeads: number }>('/api/onboarding/clear-demo', { method: 'POST', body: '{}' });
      await loadAll(true);
      setToast({ kind: 'ok', text: `${res.deletedLeads.toLocaleString('fa-IR')} سرنخ نمونه با موفقیت پاک شد.` });
    } catch (e) {
      setToast({ kind: 'error', text: e instanceof Error ? e.message : 'پاک‌سازی داده نمونه انجام نشد.' });
    }
  };
  const openUpgrade = (ctx: UpgradeContext | string = {}) => {
    setUpgradeContext(typeof ctx === 'string' ? { reason: ctx } : ctx);
    setUpgradeOpen(true);
  };
  const [updateBanner, setUpdateBanner] = useState<{ available: boolean; latestVersion: string } | null>(null);
  const [preselectedOutreach, setPreselectedOutreach] = useState<OutreachRecipientInput[]>([]);
  const [loginPassword, setLoginPassword] = useState('');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    if (typeof window === 'undefined') return 'dark';
    try { return localStorage.getItem('lead_radar_theme') === 'light' ? 'light' : 'dark'; }
    catch { return 'dark'; }
  });

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try { localStorage.setItem('lead_radar_theme', next); } catch { /* ignore */ }
    document.documentElement.setAttribute('data-theme', next);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'light' ? '#f6f8fb' : '#090b10');
  };

  useEffect(() => {
    registerApiHandlers({
      onAuth: () => setAuthRequired(true),
      onLicense: (lic) => {
        setLicenseRequired((lic as LicenseSnapshot) ?? null);
        setLicenseLocked(true);
      },
    });
    const onHashChange = () => {
      const next = readInitialView();
      setView(next);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyK' || e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        setCmdQuery('');
        setCmdOpen(o => !o);
      } else if (e.key === 'Escape') {
        if (cmdOpen) setCmdOpen(false);
        else if (topicModalOpen) setTopicModalOpen(false);
        else if (modalOpen) setModalOpen(false);
        else if (sidebarOpen) setSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cmdOpen, topicModalOpen, modalOpen, sidebarOpen]);

  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState<DesktopBridgeStatus | null>(null);
  const loadGeneration = useRef(0);
  const statusGeneration = useRef(0);
  const runsRef = useRef(runs);
  const leadsLengthRef = useRef(leads.length);
  const viewRef = useRef(view);
  runsRef.current = runs;
  leadsLengthRef.current = leads.length;
  viewRef.current = view;

  const openChromeUrl = async (targetUrl: string) => {
    try {
      const res = await fetch('/api/desktop/open-chrome', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: targetUrl }),
      });
      if (!res.ok) window.open(targetUrl, '_blank', 'noopener,noreferrer');
    } catch {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const loadAll = async (quiet = false) => {
    const generation = ++loadGeneration.current;
    if (!quiet) setLoading(true);
    try {
      const [d, p, l, r, s, c, rl, br] = await Promise.all([
        api<DashboardData>('/api/dashboard'), api<Project[]>('/api/projects'), api<Lead[]>('/api/leads?limit=100000'),
        api<Run[]>('/api/runs'), api<SourceCatalogItem[]>('/api/sources'), api<Campaign[]>('/api/campaigns'),
        api<RateLimitConfig>('/api/settings/rate-limit').catch(() => null),
        getDesktopBridgeStatus(),
      ]);
      if (generation !== loadGeneration.current) return;
      setDashboard(d); setProjects(p); setLeads(l); setRuns(r); setSources(s); setCampaigns(c);
      if (br) setBridgeStatus(br);
      if (rl && typeof rl === 'object' && !Array.isArray(rl) && typeof rl.browserIntervalMs === 'number' && typeof rl.hourlyBrowserLimit === 'number') setRateLimit(rl);
      setLoadError(''); setRefreshedAt(new Date().toISOString());
    } catch (error) {
      if (generation !== loadGeneration.current) return;
      if (error instanceof LicenseRequiredError) { setLicenseRequired(error.license); setLicenseLocked(true); }
      else if (error instanceof AuthRequiredError) setAuthRequired(true);
      else { const message = error instanceof Error ? error.message : 'خطا در دریافت اطلاعات'; setLoadError(message); setToast({ kind: 'error', text: message }); }
    } finally { if (generation === loadGeneration.current) setLoading(false); }
  };

  useEffect(() => {
    let alive = true;
    void fetch('/api/license/status').then(r => r.ok ? r.json() : null).then((l: LicenseSnapshot | null) => { if (alive && l) setLicenseInfo(l); }).catch(() => {});
    void fetch('/api/updates/status').then(r => r.ok ? r.json() : null).then((u: { available?: boolean; latestVersion?: string } | null) => { if (alive && u?.available && u.latestVersion) setUpdateBanner({ available: true, latestVersion: u.latestVersion }); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const refreshStatus = async () => {
    const generation = ++statusGeneration.current;
    try {
      const [d, p, r, br] = await Promise.all([
        api<DashboardData>('/api/dashboard'),
        api<Project[]>('/api/projects'),
        api<Run[]>('/api/runs'),
        getDesktopBridgeStatus(),
      ]);
      if (generation !== statusGeneration.current) return;
      setDashboard(d); setProjects(p); setRuns(r);
      if (br) setBridgeStatus(br);
      setLoadError(''); setRefreshedAt(new Date().toISOString());
      if (d.stats.totalLeads !== leadsLengthRef.current && (viewRef.current === 'leads' || viewRef.current === 'analytics')) {
        const l = await api<Lead[]>('/api/leads?limit=100000');
        if (generation === statusGeneration.current) setLeads(l);
      }
    } catch (error) {
      if (generation !== statusGeneration.current) return;
      if (error instanceof LicenseRequiredError) { setLicenseRequired(error.license); setLicenseLocked(true); }
      else if (error instanceof AuthRequiredError) setAuthRequired(true);
      else { const message = error instanceof Error ? error.message : 'خطا در دریافت اطلاعات'; setLoadError(message); }
    }
  };

  useEffect(() => { void loadAll(); }, []);
  useEffect(() => {
    if (authRequired || licenseLocked) return;
    const refresh = () => { if (document.visibilityState === 'visible') void refreshStatus(); };
    let timerId = 0;
    const schedule = () => {
      const active = runsRef.current.some(run => run.status === 'running' || run.status === 'queued');
      timerId = window.setTimeout(() => { refresh(); schedule(); }, active ? 3000 : 10000);
    };
    schedule();
    window.addEventListener('focus', refresh);
    return () => { window.clearTimeout(timerId); window.removeEventListener('focus', refresh); };
  }, [authRequired, licenseLocked]);
  useEffect(() => {
    if (!toast || toast.kind === 'error') return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const filteredLeads = useMemo(() => {
    const terms = bankSearchText(globalSearch).split(' ').filter(Boolean);
    return leads.filter((lead) => {
      const matchesCampaign = !selectedCampaignId || projects.find((project) => project.id === lead.projectId)?.campaignId === selectedCampaignId;
      const matchesTerm = terms.every(term => bankSearchText(`${lead.title} ${lead.phone} ${lead.city} ${lead.category} ${lead.address ?? ''} ${lead.note ?? ''}`).includes(term));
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

  const updateLead = async (lead: Lead, status: Lead['status'], note?: string) => {
    try {
      await api(`/api/leads/${lead.id}`, { method: 'PATCH', body: JSON.stringify({ status, ...(note !== undefined ? { note } : {}) }) });
      setLeads((items) => items.map((item) => item.id === lead.id ? { ...item, status, ...(note !== undefined ? { note } : {}) } : item));
      setToast({ kind: 'ok', text: 'اطلاعات سرنخ ذخیره شد.' });
    } catch (error) {
      setToast({ kind: 'error', text: error instanceof Error ? error.message : 'خطا در ذخیره' });
      throw error;
    }
  };

  const launchCampaign = async (topic: string, city = 'کل ایران', selectedSources?: BuiltInSourceId[], navigate = true) => {
    try {
      const result = await api<TopicCampaignResult>('/api/campaigns/topic', {
        method: 'POST',
        body: JSON.stringify({ topic, city, sources: selectedSources, maxPages: rateLimit?.maxPagesPerJob ?? 20, complianceAccepted: true }),
      });
      setTopicModalOpen(false);
      await loadAll(true);
      setSelectedCampaignId(result.campaign.id);
      setToast({ kind: 'ok', text: `پویش «${result.topic}» ثبت شد؛ فقط منابع دارای داده عمومی خودکار بررسی می‌شوند.` });
      if (navigate) setView('projects');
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

  const clearPreselectedOutreach = useCallback(() => setPreselectedOutreach([]), []);
  const handleNavigate = (next: View) => {
    setView(next);
    setSidebarOpen(false);
    try { if (window.location.hash !== `#/${next}`) window.location.hash = `#/${next}`; } catch { /* ignore */ }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (next === 'leads' || next === 'analytics') void loadAll(true);
  };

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
    try {
      await api('/api/auth/logout', { method: 'POST', body: '{}' });
    } catch { /* ignore network errors during logout */ } finally {
      setDashboard(null); setLeads([]); setProjects([]); setRuns([]); setCampaigns([]);
      setLicenseInfo(null); setPreselectedOutreach([]); setSelectedCampaignId(null);
      setGlobalSearch(''); setModalOpen(false); setTopicModalOpen(false); setCmdOpen(false);
      try { localStorage.removeItem('lead_radar_recent_searches'); } catch { /* ignore */ }
      setAuthRequired(true);
    }
  };

  const sendLeadsToOutreach = (items: Lead[]) => {
    const valid = items
      .map(lead => ({ lead, mobile: normalizeIranMobile(lead.phone) }))
      .filter((entry): entry is { lead: Lead; mobile: string } => Boolean(entry.mobile))
      .map(({ lead, mobile }) => ({ leadId: lead.id, phone: mobile, title: lead.title, city: lead.city, category: lead.category, source: lead.source }));
    if (!valid.length) {
      setToast({ kind: 'error', text: 'هیچ شماره موبایل معتبری (09...) در موارد انتخاب‌شده وجود ندارد.' });
      return;
    }
    setPreselectedOutreach(valid);
    setView('outreach');
  };

  if (licenseLocked) return <LicenseGateScreen initialLicense={licenseRequired} onActivated={() => { setLicenseLocked(false); setLicenseRequired(null); void loadAll(); }} />;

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
        <nav aria-label="ناوبری اصلی">
          {navGroups.map(group => (
            <div className="nav-section" key={group.title}>
              <p className="nav-label">{group.title}</p>
              {group.items.map((item) => {
                const Icon = item.icon;
                return <button key={item.id} title={item.label} aria-label={item.label} className={view === item.id ? 'active' : ''} aria-current={view === item.id ? 'page' : undefined} onClick={() => handleNavigate(item.id)}><Icon size={20} /><span>{item.label}</span>{item.id === 'leads' && leads.length > 0 && <em>{faNumber(leads.length)}</em>}{item.id === 'ratelimit' && rateLimit && <em className="rate-badge">{faNumber(Math.round(rateLimit.browserIntervalMs / 1000))}ث</em>}</button>;
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className={`chrome-bridge-card ${bridgeStatus?.connected ? 'connected' : ''}`}>
            <div className="chrome-bridge-head">
              <i className="bridge-dot" />
              <div>
                <b>{bridgeStatus?.connected ? 'مرورگر Chrome متصل' : 'در انتظار اتصال Chrome'}</b>
                <span>{bridgeStatus?.connected ? <>افزونه <bdi dir="ltr">v{bridgeStatus.version || APP_VERSION}</bdi> · پل زنده</> : 'Chrome دارای افزونه را باز کن'}</span>
              </div>
            </div>
            <div className="chrome-bridge-links">
              <a href="https://divar.ir/" onClick={(e) => { e.preventDefault(); void openChromeUrl('https://divar.ir/'); }}>دیوار</a>
              <a href="https://www.google.com/maps" onClick={(e) => { e.preventDefault(); void openChromeUrl('https://www.google.com/maps'); }}>گوگل‌مپ</a>
              <a href="chrome://extensions/" onClick={(e) => { e.preventDefault(); void openChromeUrl('chrome://extensions/'); }}>افزونه</a>
            </div>
          </div>
          <div className="compliance-mini"><Database size={18} /><div><b>نسخهٔ پرو <bdi dir="ltr">{APP_VERSION}</bdi></b><span>{licenseInfo?.valid ? (licenseInfo.enforced ? `لایسنس ${licenseInfo.plan.toUpperCase()} فعال` : 'میزکار محلی + پیام‌رسان') : 'در انتظار فعال‌سازی'}</span></div></div>
          <button className="help-link" onClick={() => void logout()}><ShieldCheck size={18} /> خروج از پنل</button>
          <button className="help-link" onClick={() => handleNavigate('settings')}><CircleHelp size={18} /> راهنمای شروع سریع</button>
        </div>
      </aside>
      {sidebarOpen && <button className="sidebar-backdrop" aria-label="بستن منو" onClick={() => setSidebarOpen(false)} />}

      <main className="main-area">
        <header className="topbar">
          <button className="icon-btn mobile-menu" aria-label="بازکردن منو" onClick={() => setSidebarOpen(true)}><Menu size={21} /></button>
          <form className="searchbox" role="search" onSubmit={event => { event.preventDefault(); handleNavigate('leads'); }}><Search size={19} /><input aria-label="جستجو در بانک سرنخ‌های عمومی" value={globalSearch} onChange={(event) => setGlobalSearch(event.target.value)} placeholder="جستجو در بانک؛ عنوان، شماره یا شهر…" />{globalSearch ? <button type="button" className="search-clear" aria-label="پاک‌کردن جستجو" onClick={() => setGlobalSearch('')}><X size={16}/></button> : <kbd className="search-kbd" dir="ltr">Ctrl K</kbd>}</form>
          <div className="topbar-actions">
            {updateBanner?.available && (
              <button type="button" className="update-ready-pill" onClick={() => handleNavigate('settings')} title="نسخه جدید آماده نصب است">
                <DownloadCloud size={14} />
                <span>آپدیت <bdi dir="ltr">v{updateBanner.latestVersion}</bdi></span>
              </button>
            )}
            <button type="button" className="rate-pill-btn" onClick={() => handleNavigate('ratelimit')} title="مدیریت سرعت و ریت‌لیمیت">
              <Sliders size={14} />
              <span>{rateLimit ? `${faNumber(Math.round(rateLimit.browserIntervalMs / 1000))}ث · ${faNumber(rateLimit.hourlyBrowserLimit)}/س` : 'ریت‌لیمیت'}</span>
            </button>
            <button type="button" className="rate-pill-btn" onClick={() => setWizardOpen(true)} title="راهنمای شروع سریع در ۴ قدم">
              <Sparkles size={14} />
              <span>شروع سریع</span>
            </button>
            <button type="button" className="rate-pill-btn" onClick={() => setGuidedSetupOpen(true)} title="بررسی سلامت سیستم و نصب هدایت‌شده افزونه">
              <ShieldCheck size={14} />
              <span>سلامت سیستم</span>
            </button>
            <button type="button" className="icon-btn cmd-trigger" onClick={() => { setCmdQuery(''); setCmdOpen(true); }} title="دسترسی سریع (Ctrl+K)" aria-label="دسترسی سریع"><Command size={18} /></button>
            <div className={`live-pill ${loadError ? 'offline' : ''}`} title={loadError || (refreshedAt ? `آخرین به‌روزرسانی: ${faDate(refreshedAt)}` : 'در حال بررسی ارتباط محلی')}><i />{loadError ? 'ارتباط محلی قطع است' : dashboard ? 'دادهٔ محلی متصل' : 'در حال اتصال…'}</div>
            <button type="button" className="icon-btn theme-toggle" onClick={toggleTheme} title={theme === 'dark' ? 'تغییر به حالت روشن' : 'تغییر به حالت تاریک'} aria-label="تغییر تم رنگی">{theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}</button>
            <button className="icon-btn" disabled={loading} onClick={() => void loadAll()} title="به‌روزرسانی داده‌ها" aria-label="به‌روزرسانی داده‌ها"><RefreshCw size={19} className={loading ? 'spin' : ''} /></button>
            <button className="primary-button" onClick={() => setTopicModalOpen(true)}><Radar size={19} /> پویش موضوعی</button>
          </div>
        </header>

        <section className="workspace">
          <ExtensionSetup onOpenGuided={() => setGuidedSetupOpen(true)} />
          <TrialBanner license={licenseInfo} onUpgrade={(reason) => openUpgrade({ reason, intent: licenseInfo?.normalizedPlan === 'trial' ? 'upgrade' : 'renew' })} />
          <SourceHealthBanner onToast={(kind, text) => setToast({ kind, text })} />
          {leads.some((l) => l.isDemo) && (
            <div className="trial-countdown-banner" role="status" aria-label="وضعیت حالت دمو">
              <div className="trial-countdown-info">
                <Sparkles size={17} />
                <span><strong>حالت دمو فعال است:</strong> {faNumber(leads.filter((l) => l.isDemo).length)} سرنخ نمونه (غیرواقعی) نمایش داده می‌شود؛ این داده‌ها وارد خروجی Excel/CSV نمی‌شوند و پیام واقعی نمی‌گیرند.</span>
              </div>
              <button type="button" className="ghost-button" onClick={() => void clearDemoData()}>
                <Trash2 size={15} /> پاک‌کردن داده‌های نمونه
              </button>
            </div>
          )}
          {dashboard && loadError && <div className="stale-data-warning" role="alert"><AlertTriangle size={19}/><span>اطلاعات فعلی مربوط به آخرین اتصال موفق است. {loadError}</span><button className="ghost-button" onClick={()=>void loadAll(true)}>تلاش دوباره</button></div>}
          <div className="workspace-utilities"><span className="workspace-breadcrumb">فضای کاری <span>/</span> <b>{navItems.find(item=>item.id===view)?.label}</b></span><CombinedExportControl/></div>
          {loading && !dashboard ? <LoadingState /> : !dashboard ? <section className="panel app-load-error" role="alert"><AlertTriangle size={30}/><h1>ارتباط با سرویس محلی برقرار نشد</h1><p>{loadError || 'سرویس را اجرا کن و دوباره تلاش کن.'}</p><button className="primary-button" onClick={() => void loadAll()}><RefreshCw size={17}/> تلاش دوباره</button></section> : <ErrorBoundary key={view} label={navItems.find(item => item.id === view)?.label}>
            {view === 'dashboard' && <RadarWorkspace publicLeads={filteredLeads} campaignId={selectedCampaignId} onPublicSearch={(topic,city)=>launchCampaign(topic,city,['iran-tejarat','niyazban'],false)} onChanged={()=>void loadAll(true)}/>}
            {view === 'business' && <BusinessContactsView />}
            {view === 'analytics' && <Overview data={dashboard} leads={leads} onSearch={()=>handleNavigate('dashboard')} onLeads={()=>handleNavigate('leads')} onRuns={()=>handleNavigate('runs')} onAds={()=>handleNavigate('captured')} onOutreach={()=>handleNavigate('outreach')} onSendLead={(lead)=>sendLeadsToOutreach([lead])}/>}
            {view === 'projects' && <CampaignsView campaigns={campaigns} projects={projects} onNew={() => setTopicModalOpen(true)} onAdvanced={() => setModalOpen(true)} onRetry={retryCampaign} onRunProject={runProject} onResults={(campaign) => { setSelectedCampaignId(campaign.id); handleNavigate('leads'); }} />}
            {view === 'leads' && <LeadsView leads={filteredLeads} projects={projects} campaigns={campaigns} selectedCampaignId={selectedCampaignId} onCampaignChange={setSelectedCampaignId} onUpdate={updateLead} onChanged={()=>void loadAll(true)} onClearSearch={()=>setGlobalSearch('')} globalSearch={globalSearch} onToast={(kind, text) => setToast({ kind, text })} onSendToOutreach={sendLeadsToOutreach} />}
            {view === 'captured' && <CloudCaptureView />}
            {view === 'outreach' && <OutreachView leads={leads} preselectedRecipients={preselectedOutreach} onClearPreselected={clearPreselectedOutreach} onToast={(kind, text)=>setToast({kind, text})} onLeadsUpdated={()=>void loadAll(true)}/>}
            {view === 'ratelimit' && <><PageHead eyebrow="پایش و تنظیمات ترافیک" title="کنترل ریت‌لیمیت و سهمیه منابع" description="کنترل زندهٔ تاخیر، همزمانی، نوسان انسانی و سهمیه ساعتی دیوار، شیپور، گوگل‌مپ و خزنده‌های وب." /><RateLimitControl standalone onSaved={()=>void loadAll(true)}/></>}
            {view === 'runs' && <RunsView runs={runs} onRefresh={() => void loadAll(true)} />}
            {view === 'exports' && <ExportsView leads={leads} projects={projects} license={licenseInfo} onUpgrade={openUpgrade} />}
            {view === 'health' && <SystemHealthView onToast={(kind, text) => setToast({ kind, text })} />}
            {view === 'trust' && <TrustCenterView onToast={(kind, text)=>setToast({kind, text})} />}
            {view === 'help' && <HelpCenterView onOpenWizard={() => setWizardOpen(true)} onOpenGuidedSetup={() => setGuidedSetupOpen(true)} onNavigate={(v) => handleNavigate(v)} />}
            {view === 'settings' && <><LicenseSettingsCard onToast={(kind, text)=>setToast({kind, text})} onLicenseChanged={setLicenseInfo}/><DesktopUpdateControl/><AgentApiCard onToast={(kind, text)=>setToast({kind, text})}/><GooglePlacesKeyCard onSaved={(msg)=>setToast({kind:'ok',text:msg})}/><RateLimitControl onSaved={()=>void loadAll(true)}/><SettingsView /></>}
          </ErrorBoundary>}
        </section>
      </main>
      <UpgradeModal open={upgradeOpen} license={licenseInfo} context={upgradeContext} onClose={() => setUpgradeOpen(false)} onToast={(kind, text) => setToast({ kind, text })} />
      <GuidedSetupModal open={guidedSetupOpen} onClose={() => setGuidedSetupOpen(false)} onToast={(kind, text) => setToast({ kind, text })} />
      <OnboardingWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onSeeded={() => void loadAll(true)}
        onStartRealSearch={(topic, city) => void launchCampaign(topic, city, ['iran-tejarat', 'niyazban'], false)}
        onToast={(kind, text) => setToast({ kind, text })}
      />

      <nav className="mobile-bottom-nav" aria-label="ناوبری سریع موبایل">
        {([['analytics', 'نمای کلی', LayoutDashboard], ['dashboard', 'جست‌وجو', Radar], ['leads', 'سرنخ‌ها', Users], ['outreach', 'پیام‌رسان', MessageCircle]] as const).map(([id, label, Icon]) => (
          <button key={id} type="button" className={view === id ? 'active' : ''} aria-current={view === id ? 'page' : undefined} onClick={() => handleNavigate(id)}>
            <Icon size={19} />
            <span>{label}</span>
          </button>
        ))}
        <button type="button" onClick={() => setSidebarOpen(true)} aria-label="همهٔ بخش‌ها">
          <Menu size={19} />
          <span>بیشتر</span>
        </button>
      </nav>

      {cmdOpen && <CommandPalette query={cmdQuery} onQuery={setCmdQuery} onClose={() => setCmdOpen(false)} onNavigate={v => { setCmdOpen(false); handleNavigate(v); }} onNewTopic={() => { setCmdOpen(false); setTopicModalOpen(true); }} onToggleTheme={() => { toggleTheme(); setCmdOpen(false); }} onToast={(kind, text) => setToast({ kind, text })} />}
      {modalOpen && <NewProjectModal onClose={() => setModalOpen(false)} onCreated={async () => { setModalOpen(false); await loadAll(true); setToast({ kind: 'ok', text: 'پروژه با موفقیت ساخته شد.' }); handleNavigate('projects'); }} />}
      {topicModalOpen && <TopicCampaignModal sources={sources} onClose={() => setTopicModalOpen(false)} onAdvanced={() => { setTopicModalOpen(false); setModalOpen(true); }} onLaunch={launchCampaign} />}
      {toast && <div className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'} aria-live="polite"><span>{toast.kind === 'ok' ? <Check size={18} /> : <AlertTriangle size={18} />}</span><p>{toast.text}</p><button type="button" className="toast-dismiss" aria-label="بستن پیام" onClick={() => setToast(null)}><X size={15}/></button></div>}
    </div>
  );
}

function CommandPalette({ query, onQuery, onClose, onNavigate, onNewTopic, onToggleTheme, onToast }: {
  query: string; onQuery: (q: string) => void; onClose: () => void; onNavigate: (v: View) => void; onNewTopic: () => void; onToggleTheme: () => void; onToast: (kind: 'ok' | 'error', text: string) => void;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const actions = useMemo(() => [
    ...navItems.map(item => ({ id: item.id, label: `رفتن به: ${item.label}`, hint: 'صفحه', run: () => onNavigate(item.id) })),
    { id: 'topic', label: 'شروع پویش موضوعی جدید', hint: 'عملیات', run: onNewTopic },
    { id: 'theme', label: 'تغییر تم روشن / تاریک', hint: 'ظاهر', run: onToggleTheme },
    {
      id: 'export',
      label: 'دانلود اکسل کامل با خلاصه گزارش',
      hint: 'خروجی',
      run: async () => {
        onClose();
        try {
          const res = await fetch('/api/export/all.xlsx?includeSummary=1');
          if (!res.ok) throw new Error('دریافت فایل اکسل ممکن نشد.');
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `lead-radar-all-${new Date().toISOString().slice(0, 10)}.xlsx`;
          document.body.append(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
          onToast('ok', 'فایل اکسل کامل آماده دانلود شد.');
        } catch (err) {
          onToast('error', err instanceof Error ? err.message : 'خروجی اکسل ناموفق بود.');
        }
      },
    },
  ], [onNavigate, onNewTopic, onToggleTheme, onClose, onToast]);
  const terms = bankSearchText(query).split(' ').filter(Boolean);
  const filtered = actions.filter(a => terms.every(t => bankSearchText(`${a.label} ${a.hint}`).includes(t)));
  useEffect(() => { setActiveIndex(0); }, [query]);
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIndex(i => Math.min(filtered.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex(i => Math.max(0, i - 1)); }
    else if (e.key === 'Enter' && filtered[activeIndex]) { e.preventDefault(); void filtered[activeIndex]!.run(); }
  };
  return <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
    <div className="modal cmd-palette" role="dialog" aria-modal="true" aria-label="فرمان سریع">
      <div className="cmd-search"><Search size={18}/><input autoFocus value={query} onKeyDown={onKeyDown} onChange={e => onQuery(e.target.value)} placeholder="جست‌وجوی بخش یا دستور سریع…" /><button type="button" onClick={onClose} aria-label="بستن"><X size={18}/></button></div>
      <div className="cmd-list" role="listbox">{filtered.length ? filtered.map((item, idx) => <button type="button" role="option" aria-selected={idx === activeIndex} key={item.id} className={`cmd-item ${idx === activeIndex ? 'is-active' : ''}`} onMouseEnter={() => setActiveIndex(idx)} onClick={() => void item.run()}><span>{item.label}</span><small>{item.hint}</small></button>) : <p className="cmd-empty">موردی یافت نشد</p>}</div>
      <div className="cmd-footer"><span>↑↓ حرکت</span><span>Enter اجرا</span><span>Esc بستن</span></div>
    </div>
  </div>;
}

function AgentApiCard({ onToast }: { onToast: (kind: 'ok' | 'error', text: string) => void }) {
  const [status, setStatus] = useState<{ enabled?: boolean; configured: boolean; hint: string }>({ enabled: false, configured: false, hint: '' });
  const [freshKey, setFreshKey] = useState('');
  const [busy, setBusy] = useState(false);

  const [relay, setRelay] = useState<{ enabled: boolean; cloudUrl: string; cloudApiKey: string; privacyConsentAccepted?: boolean; connected: boolean; lastSyncAt: string | null; lastError: string; executedCount: number } | null>(null);
  const [relayKeyInput, setRelayKeyInput] = useState('');
  const [relayUrlInput, setRelayUrlInput] = useState('https://lead-radar-jade.vercel.app');
  const [relayConsent, setRelayConsent] = useState(false);

  const [tunnel, setTunnel] = useState<{ running: boolean; starting: boolean; url: string; error: string }>({ running: false, starting: false, url: '', error: '' });

  const refreshCloud = useCallback(async () => {
    try {
      const [k, r, t] = await Promise.all([
        api<{ enabled?: boolean; configured: boolean; hint: string }>('/api/v1/key'),
        api<{ enabled: boolean; cloudUrl: string; cloudApiKey: string; privacyConsentAccepted?: boolean; connected: boolean; lastSyncAt: string | null; lastError: string; executedCount: number }>('/api/v1/cloud-relay'),
        api<{ running: boolean; starting: boolean; url: string; error: string }>('/api/v1/tunnel/status'),
      ]);
      setStatus(k);
      setRelay(r);
      if (r.privacyConsentAccepted) setRelayConsent(true);
      if (r.cloudUrl) setRelayUrlInput(curr => curr || r.cloudUrl);
      setTunnel(t);
    } catch { /* ignore */ }
  }, []);

  useSmartPoll(refreshCloud, 5000);

  const toggleAgentApi = async (enabled: boolean) => {
    setBusy(true);
    try {
      const next = await api<{ enabled: boolean; configured: boolean; hint: string }>('/api/v1/key', {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      });
      setStatus(next);
      onToast('ok', enabled ? 'API محلی فعال شد (فقط با کلید Bearer معتبر قابل دسترس است).' : 'API محلی خاموش شد.');
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : 'تغییر وضعیت API ممکن نشد.');
    } finally {
      setBusy(false);
    }
  };

  const rotate = async () => {
    setBusy(true);
    try {
      const res = await api<{ apiKey: string; hint: string; enabled?: boolean }>('/api/v1/key/rotate', { method: 'POST', body: '{}' });
      setFreshKey(res.apiKey);
      setStatus({ enabled: Boolean(res.enabled), configured: true, hint: res.hint });
      onToast('ok', 'کلید جدید API ایجنت ساخته شد؛ همین حالا کپی کنید.');
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : 'ساخت کلید ممکن نشد.');
    } finally {
      setBusy(false);
    }
  };

  const disableKey = async () => {
    setBusy(true);
    try {
      await api('/api/v1/key', { method: 'DELETE' });
      setFreshKey('');
      setStatus({ enabled: false, configured: false, hint: '' });
      onToast('ok', 'کلید API ایجنت حذف و API خاموش شد.');
    } catch { /* ignore */ } finally {
      setBusy(false);
    }
  };

  const saveRelay = async (enabled: boolean) => {
    if (enabled && !relayConsent) {
      onToast('error', 'ابتدا تیک پذیرش ارسال اطلاعات سرنخ‌ها به سرور ابری خارجی را بزنید.');
      return;
    }
    setBusy(true);
    try {
      const next = await api<typeof relay>('/api/v1/cloud-relay', {
        method: 'POST',
        body: JSON.stringify({
          enabled,
          privacyConsentAccepted: relayConsent,
          cloudUrl: relayUrlInput,
          ...(relayKeyInput.trim() ? { cloudApiKey: relayKeyInput.trim() } : {}),
        }),
      });
      setRelay(next);
      setRelayKeyInput('');
      onToast('ok', enabled ? 'همگام‌سازی ابری با Vercel فعال شد.' : 'همگام‌سازی ابری متوقف شد.');
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : 'ذخیره تنظیمات ابری ممکن نشد.');
    } finally { setBusy(false); }
  };

  const toggleTunnel = async () => {
    setBusy(true);
    try {
      if (tunnel.running) {
        const res = await api<typeof tunnel>('/api/v1/tunnel/stop', { method: 'POST', body: '{}' });
        setTunnel(res);
        onToast('ok', 'تونل مستقیم HTTPS بسته شد.');
      } else {
        onToast('ok', 'در حال راه‌اندازی تونل Cloudflare (فقط با هش SHA-256 تأییدشده)…');
        const res = await api<typeof tunnel & { generatedApiKey?: string }>('/api/v1/tunnel/start', { method: 'POST', body: '{}' });
        setTunnel(res);
        if (res.generatedApiKey) {
          setFreshKey(res.generatedApiKey);
          setStatus(prev => ({ ...prev, configured: true, hint: 'جدید' }));
        }
        onToast('ok', 'تونل مستقیم HTTPS آماده شد!');
      }
    } catch (e) {
      onToast('error', e instanceof Error ? e.message : 'راه‌اندازی تونل ممکن نشد.');
    } finally { setBusy(false); }
  };

  return (
    <section className="panel places-key-card" aria-label="اتصال ایجنت و API محلی">
      <div className="places-key-head">
        <div className="rate-limit-icon"><Command size={20} /></div>
        <div>
          <h3>API محلی و اتصال اختیاری ابری (پیش‌فرض: خاموش)</h3>
          <p>در حالت عادی هیچ داده‌ای از سیستم شما خارج نمی‌شود. فقط در صورت نیاز آگاهانه، API محلی (با کلید الزامی) یا همگام‌سازی ابری را فعال کنید.</p>
        </div>
        <span className={`status-pill ${relay?.connected || tunnel.running ? 'completed' : status.enabled ? 'running' : ''}`}>
          {relay?.connected ? 'متصل به Vercel' : tunnel.running ? 'تونل HTTPS فعال' : status.enabled ? 'API محلی روشن' : 'خاموش (ایمن)'}
        </span>
      </div>

      {/* Opt-in switch for Local REST API */}
      <div className="hwid-box">
        <div className="hwid-box-head">
          <span>API محلی (<code dir="ltr">/api/v1/*</code>) — همیشه نیازمند کلید Bearer معتبر</span>
          <button
            type="button"
            className={status.enabled ? 'ghost-button danger-button' : 'ghost-button'}
            disabled={busy || (!status.enabled && !status.configured)}
            onClick={() => void toggleAgentApi(!status.enabled)}
          >
            {status.enabled ? 'خاموش کردن API' : 'روشن کردن API'}
          </button>
        </div>
        {!status.configured && (
          <small style={{ display: 'block', opacity: 0.85, marginTop: '6px' }}>
            برای فعال‌سازی، ابتدا یک کلید محلی بسازید. هیچ دسترسی بدون کلید مجاز نیست.
          </small>
        )}
      </div>

      {/* Method 1: Vercel Cloud Relay */}
      <div className="hwid-box">
        <div className="hwid-box-head">
          <span>روش ۱ (اختیاری): اتصال به سرور ابری Vercel (<code dir="ltr">{relayUrlInput}/api/openapi.json</code>)</span>
          <span className={`status-pill ${relay?.connected ? 'completed' : ''}`}>
            {relay?.connected ? `متصل · ${relay.executedCount} فرمان` : relay?.enabled ? (relay.lastError || 'در انتظار اتصال…') : 'خاموش'}
          </span>
        </div>
        <label className="backoff-toggle" style={{ marginTop: '8px', marginBottom: '8px' }}>
          <input type="checkbox" checked={relayConsent} onChange={e => setRelayConsent(e.target.checked)} />
          <span>می‌پذیرم با فعال‌سازی این گزینه، تا ۸۰۰ سرنخ ذخیره‌شده (شامل عنوان و شماره تماس) به سرور ابری تعیین‌شده ارسال شود.</span>
        </label>
        <div className="license-activate-form">
          <input type="url" dir="ltr" value={relayUrlInput} onChange={e => setRelayUrlInput(e.target.value)} placeholder="https://lead-radar-jade.vercel.app" />
          <input type="password" dir="ltr" value={relayKeyInput} onChange={e => setRelayKeyInput(e.target.value)} placeholder={relay?.cloudApiKey ? `کلید فعلی: ${relay.cloudApiKey}` : 'کلید ابری از پنل ادمین Vercel (lr_cloud_...)'} />
          <button type="button" className="primary-button" disabled={busy || !relayConsent} onClick={() => void saveRelay(true)}>اتصال و همگام‌سازی</button>
          {relay?.enabled && <button type="button" className="ghost-button" disabled={busy} onClick={() => void saveRelay(false)}>توقف</button>}
        </div>
      </div>

      {/* Method 2: Cloudflare HTTPS Tunnel */}
      <div className="hwid-box">
        <div className="hwid-box-head">
          <span>روش ۲: تونل مستقیم HTTPS لحظه‌ای روی اینترنت (Cloudflare Tunnel)</span>
          <button type="button" className={tunnel.running ? 'ghost-button danger-button' : 'ghost-button'} disabled={busy} onClick={() => void toggleTunnel()}>
            {tunnel.running ? 'بستن تونل' : 'روشن کردن تونل HTTPS'}
          </button>
        </div>
        {safeHttpUrl(tunnel.url) && (
          <div className="hwid-copy-strip">
            <span dir="ltr">{tunnel.url}/api/openapi.json</span>
            <button type="button" className="ghost-button" onClick={() => void navigator.clipboard.writeText(`${tunnel.url}/api/openapi.json`).then(() => onToast('ok', 'لینک OpenAPI تونل کپی شد.')).catch(() => onToast('error', 'اجازهٔ کپی داده نشد.'))}>
              <Copy size={14} /> کپی OpenAPI
            </button>
          </div>
        )}
      </div>

      {freshKey && (
        <div className="hwid-copy-strip">
          <span dir="ltr">Bearer Key: {freshKey}</span>
          <div className="bulk-actions-btns">
            <button type="button" className="ghost-button" onClick={() => void navigator.clipboard.writeText(freshKey).then(() => onToast('ok', 'کلید API کپی شد.')).catch(() => onToast('error', 'اجازهٔ کپی داده نشد.'))}>
              <Copy size={14} /> کپی کلید
            </button>
            <button type="button" className="text-button" onClick={() => setFreshKey('')}>مخفی کردن</button>
          </div>
        </div>
      )}

      <div className="page-actions">
        <button type="button" className="ghost-button" disabled={busy} onClick={() => void rotate()}>
          <KeyRound size={15} /> {status.configured ? 'تولید کلید محلی جدید' : 'ساخت کلید API محلی'}
        </button>
        {status.configured && (
          <button type="button" className="ghost-button" disabled={busy} onClick={() => void disableKey()}>حذف کلید محلی</button>
        )}
        <a className="ghost-button" href="/api/openapi.json" target="_blank" rel="noopener noreferrer">
          <ExternalLink size={15} /> OpenAPI JSON محلی
        </a>
      </div>
    </section>
  );
}

function GooglePlacesKeyCard({ onSaved }: { onSaved: (msg: string) => void }) {
  const [status, setStatus] = useState<{ configured: boolean; hint: string }>({ configured: false, hint: '' });
  const [keyInput, setKeyInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { void api<{ configured: boolean; hint: string }>('/api/settings/google-places').then(setStatus).catch(() => {}); }, []);
  const save = async (val: string) => {
    setBusy(true); setErr('');
    try {
      const next = await api<{ configured: boolean; hint: string }>('/api/settings/google-places', { method: 'POST', body: JSON.stringify({ apiKey: val }) });
      setStatus(next); setKeyInput('');
      onSaved(next.configured ? 'کلید Google Places API ذخیره شد.' : 'کلید Google Places API حذف شد.');
    } catch (e) { setErr(e instanceof Error ? e.message : 'ذخیره کلید ممکن نشد.'); }
    finally { setBusy(false); }
  };
  return <section className="panel places-key-card" aria-label="تنظیمات Google Places API">
    <div className="places-key-head">
      <div className="rate-limit-icon"><KeyRound size={20}/></div>
      <div><h3>اتصال اختیاری Google Places API (جدید)</h3><p>در صورت داشتن کلید رسمی گوگل، استخراج مستقیم اطلاعات و شماره‌های گوگل مپ داخل پنل فعال می‌شود.</p></div>
      <span className={`status-pill ${status.configured ? 'completed' : ''}`}>{status.configured ? `متصل (${status.hint})` : 'تنظیم‌نشده'}</span>
    </div>
    {err && <p className="login-error" role="alert">{err}</p>}
    <form className="places-key-form" onSubmit={e => { e.preventDefault(); void save(keyInput); }}>
      <input type="password" dir="ltr" value={keyInput} onChange={e => setKeyInput(e.target.value)} placeholder="AIzaSy..." aria-label="کلید Google Places API" />
      <button type="submit" className="primary-button" disabled={busy || !keyInput.trim()}>ذخیره کلید</button>
      {status.configured && <button type="button" className="ghost-button" disabled={busy} onClick={() => void save('')}>حذف کلید</button>}
    </form>
  </section>;
}

function PageHead({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description: string; actions?: React.ReactNode }) {
  return <div className="page-head"><div><p>{eyebrow}</p><h1>{title}</h1><span>{description}</span></div>{actions && <div className="page-actions">{actions}</div>}</div>;
}

function CampaignsView({ campaigns, projects, onNew, onAdvanced, onRetry, onRunProject, onResults }: { campaigns: Campaign[]; projects: Project[]; onNew: () => void; onAdvanced: () => void; onRetry: (campaign: Campaign) => void; onRunProject: (project: Project) => void; onResults: (campaign: Campaign) => void }) {
  return <>
    <PageHead eyebrow="جستجوی منابع عمومی" title="پویش‌های موضوعی" description="موضوع، محدوده و گزارش هر پویش؛ آگهی‌های مرورگر و نقشه‌ها مسیر جداگانه در رادار دارند." actions={<><button className="ghost-button" onClick={onAdvanced}><Globe2 size={17} /> لینک اختصاصی</button><button className="primary-button" onClick={onNew}><Radar size={18} /> پویش جدید</button></>} />
    {campaigns.length ? <div className="campaign-grid">{campaigns.map((campaign) => {
      const active = campaign.status === 'running' || campaign.status === 'queued';
      const sourceProjects = projects.filter((project) => project.campaignId === campaign.id);
      return <article className="campaign-card" key={campaign.id}>
        <div className="campaign-card-head"><div className="campaign-topic-icon">{active ? <LoaderCircle className="spin" size={24} /> : <Radar size={24} />}</div><div><span>پویش #{faNumber(campaign.id)}</span><h3>{campaign.topic}</h3></div><em className={`campaign-status ${campaign.status}`}>{statusLabel[campaign.status]}</em></div>
        <div className="campaign-sources">{campaign.sources.map((source) => <span className={`source-${source}`} key={source}><i />{sourceLabel[source]}</span>)}</div>
        <div className="live-source-links"><b><Globe2 size={15} /> مشاهده سایت واقعی:</b>{sourceProjects.map((project) => { const pUrl = safeHttpUrl(project.targetUrl); return pUrl ? <a href={pUrl} target="_blank" rel="noopener noreferrer" key={project.id}><span>{sourceLabel[project.source]}</span><small>{project.source === 'divar' || project.source === 'sheypoor' ? 'بررسی دستی در سایت اصلی' : 'داده عمومی · خزش مجاز'}</small><ExternalLink size={14} /></a> : <span key={project.id}>{sourceLabel[project.source]}</span>; })}</div>
        <div className="campaign-metrics"><div><small>نتیجه تجمیعی</small><b>{faNumber(campaign.leadsFound)} <em>سرنخ</em></b></div><div><small>منابع ثبت‌شده</small><b>{faNumber(campaign.projectCount)} <em>سایت</em></b></div><div><small>محدوده</small><b>{campaign.city || 'کل ایران'}</b></div><div><small>زمان ساخت</small><b>{faDate(campaign.createdAt)}</b></div></div>
        <div className="campaign-progress"><div><span>{active ? 'در حال جمع‌آوری از همه منابع…' : 'پردازش منابع پایان یافت'}</span><b>{faNumber(campaign.progress)}٪</b></div><i><span style={{ width: `${campaign.progress}%` }} /></i></div>
        <div className="campaign-actions-row">{!active && <button className="ghost-button" onClick={() => onRetry(campaign)}><RefreshCw size={17} /> اجرای دوباره همه منابع</button>}<button className="ghost-button" onClick={() => onResults(campaign)}><Eye size={17} /> مشاهده همه نتایج</button><a className="primary-button" href={`/api/campaigns/${campaign.id}/export.csv`}><Download size={17} /> خروجی یکجای CSV</a></div>
      </article>;
    })}</div> : <EmptyState icon={Target} title="هنوز پویشی ثبت نشده" text="موضوع و شهر را مشخص کن؛ منابع عمومی بررسی و شماره‌های موجود ذخیره می‌شوند." action="ساخت اولین پویش" onAction={onNew} />}
    {projects.filter(p => !p.campaignId && !['google-maps', 'neshan', 'balad', 'avval'].includes(p.source)).length > 0 && (
      <section className="panel standalone-projects">
        <PanelTitle title="پروژه‌های لینک اختصاصی" subtitle="پروژه‌های ساخته‌شده با آدرس مستقیم سایت" icon={Globe2} />
        <div className="standalone-list">
          {projects.filter(p => !p.campaignId && !['google-maps', 'neshan', 'balad', 'avval'].includes(p.source)).map(project => (
            <div className="standalone-item" key={project.id}>
              <div><b>{project.name}</b><small dir="ltr">{project.targetUrl}</small></div>
              <button className="ghost-button" disabled={project.status === 'running'} onClick={() => onRunProject(project)}><RefreshCw size={15}/> {project.status === 'running' ? 'در حال اجرا' : 'اجرا'}</button>
            </div>
          ))}
        </div>
      </section>
    )}
  </>;
}

function LeadsView({ leads, campaigns, selectedCampaignId, onCampaignChange, onUpdate, onChanged, onClearSearch, globalSearch, onToast, onSendToOutreach }: { leads: Lead[]; projects: Project[]; campaigns: Campaign[]; selectedCampaignId: number | null; onCampaignChange: (id: number | null) => void; onUpdate: (lead: Lead, status: Lead['status'], note?: string) => Promise<void>; onChanged: () => void; onClearSearch: () => void; globalSearch: string; onToast: (kind: 'ok' | 'error', text: string) => void; onSendToOutreach: (items: Lead[]) => void }) {
  const initial: BankFilters = { search: '', source: '', city: '', category: '', status: '', phoneOnly: false, minScore: 0, sort: 'latest' };
  const [filters, setFilters] = useState<BankFilters>(initial);
  const [viewMode, setViewMode] = useState<'table' | 'kanban'>('table');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [inspecting, setInspecting] = useState<Lead | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [kanbanLimit, setKanbanLimit] = useState(35);
  const visible = useMemo(() => filterBankLeads(leads, filters), [leads, filters]);
  const pageCount = Math.max(1, Math.ceil(visible.length / 50));
  const activePage = Math.min(page, pageCount);
  const pageRows = visible.slice((activePage - 1) * 50, activePage * 50);
  useEffect(() => { setPage(1); setSelectedIds([]); setConfirmDelete(false); }, [filters, selectedCampaignId, globalSearch]);
  const options = (key: 'source' | 'city' | 'category') => Array.from(new Set(leads.map(lead => lead[key]).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fa'));
  const change = (key: keyof BankFilters, value: string | boolean | number) => setFilters(current => ({ ...current, [key]: value }));
  const reset = () => { setFilters(initial); onCampaignChange(null); onClearSearch(); };
  const hasFilters = Boolean(globalSearch.trim()) || selectedCampaignId !== null || Object.entries(filters).some(([key, value]) => value !== initial[key as keyof BankFilters]);
  const exportQuery = new URLSearchParams({ source: filters.source, city: filters.city, category: filters.category, status: filters.status, search: `${globalSearch} ${filters.search}`.trim(), minScore: String(filters.minScore), phoneOnly: filters.phoneOnly ? '1' : '0', sort: filters.sort, summary: '1' });
  if (selectedCampaignId) exportQuery.set('campaignId', String(selectedCampaignId));
  const phones = new Set(visible.map(lead => lead.phone).filter(Boolean)).size;
  const downloadVisible = (rows = visible) => {
    const url = URL.createObjectURL(new Blob([visibleLeadsCsv(rows)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `lead-radar-filtered-${new Date().toISOString().slice(0, 10)}.csv`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };
  const bulkStatus = async (status: Lead['status']) => {
    if (!selectedIds.length) return;
    setBulkBusy(true);
    try {
      const res = await api<{ changed: number }>('/api/leads/bulk-status', { method: 'POST', body: JSON.stringify({ ids: selectedIds, status }) });
      onToast('ok', `وضعیت ${faNumber(res.changed)} سرنخ تغییر یافت.`);
      setSelectedIds([]);
      onChanged();
    } catch (e) { onToast('error', e instanceof Error ? e.message : 'عملیات گروهی انجام نشد.'); }
    finally { setBulkBusy(false); }
  };
  const bulkDelete = async () => {
    if (!selectedIds.length) return;
    setBulkBusy(true);
    try {
      const res = await api<{ changed: number }>('/api/leads/bulk-delete', { method: 'POST', body: JSON.stringify({ ids: selectedIds, confirm: true }) });
      onToast('ok', `${faNumber(res.changed)} سرنخ حذف شد.`);
      setSelectedIds([]);
      setConfirmDelete(false);
      onChanged();
    } catch (e) { onToast('error', e instanceof Error ? e.message : 'حذف گروهی انجام نشد.'); }
    finally { setBulkBusy(false); }
  };

  return <>
    <PageHead eyebrow="تماس‌های ثبت‌شده · روی دستگاه شما" title="بانک سرنخ‌ها" description="شمارهٔ کامل، نوع خط، منبع اصلی و یادداشت پیگیری در یک جا؛ این بانک از جزئیاتِ بدون شمارهٔ آگهی‌ها جداست." actions={<><div className="segmented-tabs" role="group" aria-label="حالت نمایش بانک"><button type="button" aria-pressed={viewMode === 'table'} onClick={() => setViewMode('table')}><Table2 size={15}/> جدول</button><button type="button" aria-pressed={viewMode === 'kanban'} onClick={() => setViewMode('kanban')}><Kanban size={15}/> کانبان CRM</button></div><button className="ghost-button" disabled={!visible.length} onClick={() => downloadVisible(visible)}><Download size={17} /> CSV همین نتایج</button><a className="primary-button" href={`/api/export.xlsx?${exportQuery}`}><FileSpreadsheet size={18}/> اکسل نتایج فیلترشده</a></>} />
    <div className="bank-overview"><div><Phone size={19}/><span>شمارهٔ یکتا<b>{faNumber(phones)}</b></span></div><div><Database size={19}/><span>نتیجهٔ نمایش‌داده‌شده<b>{faNumber(visible.length)}</b></span></div><div><BadgeCheckIcon count={visible.filter(lead => lead.status === 'qualified').length}/></div></div>
    <section className="panel bank-filter-panel" aria-label="فیلتر بانک سرنخ‌ها"><div className="bank-filter-heading"><strong><ListFilter size={18}/> جستجو و فیلتر</strong>{hasFilters && <button className="text-button" onClick={reset}><X size={15}/> پاک‌کردن فیلترها</button>}</div>
      <div className="bank-filter-grid"><label className="bank-search"><span>عنوان، شماره، یادداشت یا دسته</span><div><Search size={17}/><input value={filters.search} onChange={event => change('search', event.target.value)} placeholder="مثلاً کیف تهران یا ۰۹۱۲…"/></div></label>
        <label><span>پویش</span><select value={selectedCampaignId ?? ''} onChange={event => onCampaignChange(event.target.value ? Number(event.target.value) : null)}><option value="">همهٔ پویش‌ها</option>{campaigns.map(campaign => <option value={campaign.id} key={campaign.id}>{campaign.topic}</option>)}</select></label>
        <label><span>منبع</span><select value={filters.source} onChange={event => change('source', event.target.value)}><option value="">همهٔ منابع</option>{options('source').map(value => <option value={value} key={value}>{sourceLabel[value] ?? value}</option>)}</select></label>
        <label><span>شهر</span><select value={filters.city} onChange={event => change('city', event.target.value)}><option value="">همهٔ شهرها</option>{options('city').map(value => <option value={value} key={value}>{value}</option>)}</select></label>
        <label><span>دسته‌بندی</span><select value={filters.category} onChange={event => change('category', event.target.value)}><option value="">همهٔ دسته‌ها</option>{options('category').map(value => <option value={value} key={value}>{value}</option>)}</select></label>
        <label><span>وضعیت پیگیری</span><select value={filters.status} onChange={event => change('status', event.target.value)}><option value="">همهٔ وضعیت‌ها</option><option value="new">جدید</option><option value="qualified">باارزش</option><option value="contacted">پیگیری‌شده</option><option value="excluded">کنارگذاشته</option></select></label>
        <label><span>حداقل امتیاز</span><select value={filters.minScore} onChange={event => change('minScore', Number(event.target.value))}><option value="0">بدون محدودیت</option><option value="50">۵۰ از ۱۰۰</option><option value="70">۷۰ از ۱۰۰</option><option value="90">۹۰ از ۱۰۰</option></select></label>
        <label><span>مرتب‌سازی</span><select value={filters.sort} onChange={event => change('sort', event.target.value)}><option value="latest">تازه‌ترین</option><option value="score">بالاترین امتیاز</option><option value="title">عنوان کسب‌وکار</option></select></label>
      </div><div className="bank-filter-footer"><label><input type="checkbox" checked={filters.phoneOnly} onChange={event => change('phoneOnly', event.target.checked)}/> فقط تماس‌های دارای شماره</label><span>{faNumber(visible.length)} از {faNumber(leads.length)} نتیجهٔ بارگیری‌شده</span></div>
    </section>
    {selectedIds.length > 0 && (
      <div className="bulk-action-bar panel" role="region" aria-label="عملیات گروهی">
        <span><b>{faNumber(selectedIds.length)}</b> سرنخ انتخاب شده</span>
        <div className="bulk-actions-btns">
          <button type="button" className="primary-button" disabled={bulkBusy} onClick={() => onSendToOutreach(leads.filter(l => selectedIds.includes(l.id)))}><Send size={14}/> ارسال پیام گروهی</button>
          <button type="button" className="ghost-button" disabled={bulkBusy} onClick={() => void bulkStatus('qualified')}>علامت‌گذاری باارزش</button>
          <button type="button" className="ghost-button" disabled={bulkBusy} onClick={() => void bulkStatus('contacted')}>پیگیری‌شده</button>
          <button type="button" className="ghost-button" disabled={bulkBusy} onClick={() => downloadVisible(leads.filter(l => selectedIds.includes(l.id)))}>CSV انتخاب‌شده‌ها</button>
          {confirmDelete ? (
            <>
              <button type="button" className="ghost-button danger-button" disabled={bulkBusy} onClick={() => void bulkDelete()}><Trash2 size={14}/> تأیید حذف {faNumber(selectedIds.length)} مورد</button>
              <button type="button" className="text-button" onClick={() => setConfirmDelete(false)}>لغو</button>
            </>
          ) : (
            <button type="button" className="ghost-button danger-button" disabled={bulkBusy} onClick={() => setConfirmDelete(true)}><Trash2 size={14}/> حذف</button>
          )}
          <button type="button" className="text-button" onClick={() => { setSelectedIds([]); setConfirmDelete(false); }}>انصراف</button>
        </div>
      </div>
    )}
    {viewMode === 'kanban' ? (
      <section className="kanban-board" aria-label="بورد کانبان سرنخ‌ها">
        {(['new', 'qualified', 'contacted', 'excluded'] as const).map(colStatus => {
          const colLeads = visible.filter(l => l.status === colStatus);
          return (
            <div className={`kanban-col status-${colStatus}`} key={colStatus}>
              <header className="kanban-col-head">
                <strong>{statusLabel[colStatus]}</strong>
                <span>{faNumber(colLeads.length)}</span>
              </header>
              <div className="kanban-cards">
                {colLeads.slice(0, kanbanLimit).map(lead => {
                  const mobile = normalizeIranMobile(lead.phone);
                  const telHref = safeTelHref(lead.phone);
                  return (
                  <article className="kanban-card" key={lead.id}>
                    <div className="kanban-card-top">
                      <b title={lead.title}>{lead.title}</b>
                      <span className="kanban-score">{faNumber(lead.score)}</span>
                    </div>
                    <small>{lead.city || '—'} · {sourceLabel[lead.source] ?? lead.source}</small>
                    {lead.phone && (telHref ? <a href={telHref} dir="ltr" className="kanban-phone">{lead.phone}</a> : <span dir="ltr" className="kanban-phone">{lead.phone}</span>)}
                    {lead.note && <p className="kanban-note">{lead.note}</p>}
                    <div className="kanban-card-actions">
                      <select aria-label={`وضعیت ${lead.title}`} value={lead.status} onChange={e => void onUpdate(lead, e.target.value as Lead['status'])}>
                        <option value="new">جدید</option><option value="qualified">باارزش</option><option value="contacted">پیگیری‌شده</option><option value="excluded">کنارگذاشته</option>
                      </select>
                      <button type="button" className="icon-btn mini-btn" title="جزئیات" onClick={() => setInspecting(lead)}><Eye size={13}/></button>
                      {mobile && <button type="button" className="icon-btn mini-btn" title="ارسال پیام در پیام‌رسان" onClick={() => onSendToOutreach([lead])}><Send size={13}/></button>}
                    </div>
                  </article>
                  );
                })}
                {colLeads.length > kanbanLimit && (
                  <button type="button" className="ghost-button kanban-more-btn" onClick={() => setKanbanLimit(curr => curr + 35)}>
                    نمایش بیشتر ({faNumber(colLeads.length - kanbanLimit)} مورد باقی‌مانده)
                  </button>
                )}
                {!colLeads.length && <p className="kanban-empty">خالی</p>}
              </div>
            </div>
          );
        })}
      </section>
    ) : (
      <section className="panel table-panel bank-table-panel">{visible.length ? <><LeadsTable leads={pageRows} selectedIds={selectedIds} onToggleId={id => setSelectedIds(curr => curr.includes(id) ? curr.filter(x => x !== id) : [...curr, id])} onToggleAll={() => { const ids = pageRows.map(r => r.id); const all = ids.every(id => selectedIds.includes(id)); setSelectedIds(curr => all ? curr.filter(id => !ids.includes(id)) : [...new Set([...curr, ...ids])]); }} onInspect={setInspecting} onUpdate={(lead, status) => void onUpdate(lead, status)} /><div className="bank-pagination"><span>صفحهٔ {faNumber(activePage)} از {faNumber(pageCount)} · حداکثر ۵۰ ردیف در صفحه</span><div><button className="ghost-button" disabled={activePage <= 1} onClick={() => setPage(activePage - 1)}>قبلی</button><button className="ghost-button" disabled={activePage >= pageCount} onClick={() => setPage(activePage + 1)}>بعدی</button></div></div></> : <EmptyState icon={Search} title={hasFilters ? 'نتیجه‌ای با این فیلترها پیدا نشد' : 'بانک تماس هنوز خالی است'} text={hasFilters ? 'فیلترها را تغییر بده یا پاک کن؛ داده‌های قبلی حذف نشده‌اند.' : 'از رادار یا کسب‌وکارهای نقشه شروع کن. فقط شمارهٔ واقعیِ ثبت‌شده اینجا نشان داده می‌شود.'} action={hasFilters ? 'پاک‌کردن فیلترها' : undefined} onAction={reset}/>}</section>
    )}
    {inspecting && <LeadInspector lead={inspecting} onClose={() => setInspecting(null)} onSave={async (status, note) => { await onUpdate(inspecting, status, note); setInspecting(prev => prev ? { ...prev, status, note } : null); }} />}
    <LeadBankCleanup onChanged={onChanged}/>
  </>;
}

function BadgeCheckIcon({ count }: { count: number }) {
  return <><Star size={19}/><span>باارزش در این فیلتر<b>{faNumber(count)}</b></span></>;
}

function LeadInspector({ lead, onClose, onSave }: { lead: Lead; onClose: () => void; onSave: (status: Lead['status'], note: string) => Promise<void> }) {
  const [status, setStatus] = useState<Lead['status']>(lead.status);
  const [note, setNote] = useState(lead.note ?? '');
  const [saving, setSaving] = useState(false);
  const area = lead.phone ? iranPhoneAreaInfo(lead.phone) : null;
  const mobile = normalizeIranMobile(lead.phone);
  const telHref = safeTelHref(lead.phone);
  const srcHref = safeHttpUrl(lead.url);
  const siteHref = safeHttpUrl(lead.website);
  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !saving) onClose(); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose, saving]);
  return <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && !saving && onClose()}>
    <div className="modal lead-inspector" role="dialog" aria-modal="true" aria-label={`جزئیات ${lead.title}`}>
      <div className="modal-head"><div><span><Users size={20}/></span><div><h2>{lead.title}</h2><p>{sourceLabel[lead.source] ?? lead.source} · {lead.city || 'شهر ثبت نشده'}</p></div></div><button type="button" onClick={onClose} aria-label="بستن"><X size={20}/></button></div>
      <div className="form-body">
        <div className="inspector-meta-grid">
          <div><small>شماره تماس</small><strong dir="ltr">{lead.phone || '—'}</strong>{area && <span>{area.label}</span>}</div>
          <div><small>امتیاز کیفی</small><strong>{faNumber(lead.score)} از ۱۰۰</strong>{lead.rating && <span><Star size={12}/> {lead.rating}</span>}</div>
          <div><small>دسته‌بندی</small><strong>{lead.category || 'ثبت نشده'}</strong></div>
          <div><small>زمان ثبت</small><strong>{faDate(lead.verifiedAt || lead.discoveredAt)}</strong></div>
        </div>
        {lead.address && <div className="inspector-row"><MapPin size={15}/> <span>{lead.address}</span></div>}
        {lead.openingHours && <div className="inspector-row"><Clock size={15}/> <span>{lead.openingHours}</span></div>}
        {lead.coordinates && <div className="inspector-row"><Globe2 size={15}/> <span dir="ltr">{lead.coordinates}</span></div>}
        {lead.description && <div className="inspector-desc">{lead.description}</div>}
        <div className="inspector-links">
          {telHref && <a className="ghost-button" href={telHref}><Phone size={15}/> تماس</a>}
          {mobile && <a className="ghost-button whatsapp-link" href={`https://wa.me/98${mobile.slice(1)}?text=${encodeURIComponent(`سلام وقت بخیر، درباره «${lead.title}» تماس گرفتم.`)}`} target="_blank" rel="noopener noreferrer">واتساپ <ExternalLink size={13}/></a>}
          {srcHref && <a className="ghost-button" href={srcHref} target="_blank" rel="noopener noreferrer">صفحه منبع <ExternalLink size={13}/></a>}
          {siteHref && <a className="ghost-button" href={siteHref} target="_blank" rel="noopener noreferrer">وب‌سایت <ExternalLink size={13}/></a>}
        </div>
        <label><span>وضعیت پیگیری</span><select value={status} onChange={e => setStatus(e.target.value as Lead['status'])}><option value="new">جدید</option><option value="qualified">باارزش</option><option value="contacted">پیگیری‌شده</option><option value="excluded">کنارگذاشته</option></select></label>
        <label><span>یادداشت پیگیری</span><textarea rows={3} value={note} onChange={e => setNote(e.target.value)} placeholder="نتیجه تماس، زمان پیگیری بعدی یا جزئیات سفارش…" /></label>
      </div>
      <div className="modal-actions"><button type="button" className="ghost-button" onClick={onClose}>بستن</button><button type="button" className="primary-button" disabled={saving} onClick={async () => { setSaving(true); try { await onSave(status, note); onClose(); } catch { /* keep modal open so user edits are preserved */ } finally { setSaving(false); } }}>{saving ? 'در حال ذخیره…' : 'ذخیره تغییرات'}</button></div>
    </div>
  </div>;
}

function LeadsTable({ leads, compact = false, selectedIds = [], onToggleId, onToggleAll, onInspect, onUpdate }: { leads: Lead[]; compact?: boolean; selectedIds?: number[]; onToggleId?: (id: number) => void; onToggleAll?: () => void; onInspect?: (lead: Lead) => void; onUpdate?: (lead: Lead, status: Lead['status']) => void }) {
  const [copied, setCopied] = useState<number | null>(null);
  const [copyError, setCopyError] = useState('');
  useEffect(() => { if (copied === null) return; const timer = window.setTimeout(() => setCopied(null), 2_000); return () => window.clearTimeout(timer); }, [copied]);
  const copyPhone = async (lead: Lead) => {
    try { await navigator.clipboard.writeText(lead.phone); setCopied(lead.id); setCopyError(''); }
    catch { setCopyError('اجازهٔ کپی داده نشد؛ شماره را انتخاب و کپی کن.'); }
  };
  if (!leads.length) return <EmptyMini text="هنوز سرنخی برای نمایش وجود ندارد." />;
  return <>{copyError && <div className="bank-inline-message" role="alert">{copyError}</div>}<span className="sr-only" role="status">{copied !== null ? 'شماره کپی شد.' : ''}</span><div className={`table-scroll ${compact ? '' : 'bank-responsive-table'}`}><table><thead><tr>{!compact && onToggleAll && <th className="check-col"><input type="checkbox" aria-label="انتخاب همه" checked={leads.length > 0 && leads.every(l => selectedIds.includes(l.id))} onChange={onToggleAll} /></th>}<th>کسب‌وکار / عنوان</th><th>شمارهٔ ثبت‌شده</th><th>موقعیت</th><th>منبع و زمان ثبت</th><th>امتیاز</th>{!compact && <th>پیگیری</th>}<th>مرجع</th></tr></thead><tbody>{leads.map(lead => {
    const area = lead.phone ? iranPhoneAreaInfo(lead.phone) : null;
    const mobile = normalizeIranMobile(lead.phone);
    const telHref = safeTelHref(lead.phone);
    const srcHref = safeHttpUrl(lead.url);
    const siteHref = safeHttpUrl(lead.website);
    return <tr key={lead.id} className={selectedIds.includes(lead.id) ? 'row-selected' : ''}>
      {!compact && onToggleId && <td className="check-col"><input type="checkbox" aria-label={`انتخاب ${lead.title}`} checked={selectedIds.includes(lead.id)} onChange={() => onToggleId(lead.id)} /></td>}
      <td data-label="عنوان"><div className="lead-title"><div>{lead.title.slice(0, 1)}</div><span><b title={lead.title}>{lead.title}</b><small>{lead.category || 'دسته ثبت نشده'}{lead.isBusiness && ' · کسب‌وکار'}{lead.rating ? ` · ★ ${lead.rating}` : ''}</small>{!compact && lead.address && <small className="lead-address" title={lead.address}>{lead.address}</small>}{!compact && lead.note && <small className="lead-note-preview">📝 {lead.note}</small>}</span></div></td>
      <td data-label="شماره"><div className={`phone-cell ${lead.phone ? 'registered' : 'missing'}`}>{lead.phone ? <>{telHref ? <a href={telHref} dir="ltr">{lead.phone}</a> : <span dir="ltr">{lead.phone}</span>}<button onClick={() => void copyPhone(lead)} aria-label={`کپی شمارهٔ ${lead.title}`} title={copied === lead.id ? 'کپی شد' : 'کپی شماره'}>{copied === lead.id ? <Check size={16}/> : <Copy size={16}/>}</button>{mobile && <a href={`https://wa.me/98${mobile.slice(1)}?text=${encodeURIComponent(`سلام وقت بخیر، درباره «${lead.title}» تماس گرفتم.`)}`} target="_blank" rel="noopener noreferrer" className="whatsapp-quick-link" title="گفتگو در واتساپ">واتساپ</a>}</> : <span>شماره ثبت نشده</span>}</div>{!compact && <small className="phone-provenance">{area ? `${area.label} · ` : ''}{lead.contactBasis === 'public-business' ? 'تماس عمومی کسب‌وکار' : lead.contactBasis === 'direct-consent' ? 'تماس دارای رضایت' : lead.phone ? 'منتشرشده در منبع عمومی' : 'فقط اطلاعات اولیه'}</small>}</td>
      <td data-label="شهر"><span className="lead-city">{lead.city || area?.city || 'شهر ثبت نشده'}</span></td><td data-label="منبع"><span className="source-badge">{sourceLabel[lead.source] ?? lead.source}</span>{!compact && <small className="lead-registered-at">{faDate(lead.verifiedAt || lead.discoveredAt)}</small>}</td>
      <td data-label="امتیاز"><div className="score"><span style={{ '--score': `${Math.max(0, Math.min(100, lead.score))}%` } as React.CSSProperties}><i /></span><b>{faNumber(lead.score)}</b></div></td>
      {!compact && <td data-label="پیگیری"><select aria-label={`وضعیت پیگیری ${lead.title}`} className={`status-select ${lead.status}`} value={lead.status} onChange={event => onUpdate?.(lead, event.target.value as Lead['status'])}><option value="new">جدید</option><option value="qualified">باارزش</option><option value="contacted">پیگیری‌شده</option><option value="excluded">کنارگذاشته</option></select></td>}
      <td data-label="مرجع"><div className="ref-actions">{!compact && onInspect && <button type="button" className="text-button" onClick={() => onInspect(lead)}><Eye size={13}/> جزئیات</button>}{srcHref && <a className="source-view-link" href={srcHref} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> صفحهٔ اصلی</a>}{!compact && siteHref && <a className="business-website" href={siteHref} target="_blank" rel="noopener noreferrer">وب‌سایت <ArrowUpLeft size={12}/></a>}</div></td>
    </tr>;
  })}</tbody></table></div></>;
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

function ExportsView({ leads, projects, license, onUpgrade }: { leads: Lead[]; projects: Project[]; license: LicenseSnapshot | null; onUpgrade: (ctx: UpgradeContext) => void }) {
  const isTrialLimited = (license?.normalizedPlan === 'trial' || license?.plan === 'trial') && leads.length > 25;
  return <>
    <PageHead eyebrow="تحویل دادهٔ واقعی" title="خروجی و گزارش" description="اکسل کلی از همهٔ بانک‌های محلی در بالای صفحه در دسترس است. خروجی فیلترشده را از بانک سرنخ‌ها بگیر." />
    {isTrialLimited && (
      <div className="trial-countdown-banner expiring" style={{ marginBottom: 14 }} role="status">
        <div className="trial-countdown-info">
          <Sparkles size={17} />
          <span>در دوره آزمایشی خروجی تا <b>۲۵ ردیف</b> فعال است (در بانک شما {faNumber(leads.length)} سرنخ وجود دارد). می‌توانید نمونه ۲۵ ردیفی بگیرید یا برای خروجی نامحدود ارتقا دهید.</span>
        </div>
        <div className="page-actions">
          <a href="/api/export.xlsx?summary=1&trialSample=1" className="ghost-button anchor-button">دانلود نمونه ۲۵ ردیفی</a>
          <button type="button" className="primary-button" onClick={() => onUpgrade({ reason: 'برای دانلود کامل تمام سرنخ‌ها در Excel/CSV، به پلن پایه (Basic) یا بالاتر ارتقا دهید.', initialPlan: 'basic', sampleExportUrl: '/api/export.xlsx?summary=1&trialSample=1' })}>ارتقا به نامحدود</button>
        </div>
      </div>
    )}
    <div className="export-grid"><section className="panel export-card"><div className="export-icon csv"><FileSpreadsheet size={28} /></div><h3>بانک تماس‌های عمومی</h3><p>شماره‌ها به‌صورت متن ذخیره می‌شوند تا صفر اول در اکسل حفظ شود. شیت خلاصه گزارش، آدرس، لینک منبع، امتیاز و یادداشت پیگیری هم در XLSX می‌آیند.</p><div className="export-facts"><span>{faNumber(leads.length)} ردیف محلی</span><span>شمارهٔ کامل</span><span>شیت خلاصه آمار</span></div><div className="page-actions"><a href={isTrialLimited ? '/api/export.xlsx?summary=1&trialSample=1' : '/api/export.xlsx?summary=1'} className="primary-button anchor-button"><Download size={18} /> {isTrialLimited ? 'اکسل نمونه ۲۵ ردیفی' : 'اکسل بانک عمومی'}</a><a href={isTrialLimited ? '/api/export.csv?trialSample=1' : '/api/export.csv'} className="ghost-button anchor-button">{isTrialLimited ? 'CSV نمونه' : 'CSV ساده'}</a>{isTrialLimited && <button type="button" className="ghost-button" onClick={() => onUpgrade({ reason: 'خروجی نامحدود Excel و CSV در پلن‌های Basic، Pro و Team فعال است.', initialPlan: 'basic' })}><Sparkles size={15}/> خروجی کامل</button>}</div></section>
      <section className="panel export-summary"><PanelTitle title="خلاصهٔ بانک عمومی" subtitle="شامل مخاطبان نقشه و اصناف ثبت‌شده" icon={Database} /><div className="summary-list"><div><span>تعداد ردیف‌های بارگیری‌شده</span><b>{faNumber(leads.length)}</b></div><div><span>شماره‌های یکتا</span><b>{faNumber(new Set(leads.map(lead => lead.phone).filter(Boolean)).size)}</b></div><div><span>امتیاز ۷۰ و بیشتر</span><b>{faNumber(leads.filter(lead => lead.score >= 70).length)}</b></div><div><span>پروژه‌ها</span><b>{faNumber(projects.length)}</b></div></div><p className="export-explanation">ردیف بدون شماره، مخاطب آمادهٔ تماس نیست. فایل کلی ممکن است جزئیات آگهی‌های بدون شماره را هم داشته باشد؛ ستون شماره وضعیت واقعی را نشان می‌دهد.</p></section></div>
  </>;
}

function SettingsView() {
  const [extensionVersion, setExtensionVersion] = useState('');
  useEffect(() => { let live = true; void fetch('/lead-radar-extension.json').then(response => response.ok ? response.json() : null).then(data => { if (live && typeof data?.version === 'string') setExtensionVersion(data.version); }).catch(() => {}); return () => { live = false; }; }, []);
  return <>
    <PageHead eyebrow="نسخهٔ محلی" title="راهنما و تنظیمات" description="پنل، پایگاه داده و فایل‌ها روی همین دستگاه هستند؛ این نسخه به فضای ابری وابسته نیست." />
    <div className="settings-grid"><section className="panel settings-section"><PanelTitle title="شروع در ۳ قدم" subtitle="در همان Chrome دارای افزونه" icon={Radar} /><ol className="setup-steps"><li><span>۱</span><div><b>افزونه را نصب یا تازه‌سازی کن</b><p>ZIP را استخراج کن؛ در chrome://extensions حالت Developer mode و Load unpacked را انتخاب کن. برای به‌روزرسانی، فایل‌ها را جایگزین و Reload بزن.</p><a className="ghost-button" href="/lead-radar-extension.zip"><Download size={16}/> دریافت افزونه {extensionVersion && <small dir="ltr">v{extensionVersion}</small>}</a></div></li><li><span>۲</span><div><b>پنل را در همان Chrome باز کن</b><p>اتصال افزونه را در رادار یکپارچه بررسی کن. نشست دیوار و شیپور در مرورگر خودت می‌ماند؛ کد پیامکی را فقط در سایت اصلی وارد کن.</p></div></li><li><span>۳</span><div><b>موضوع بده؛ ریت‌لیمیت را تنظیم و اجرا کن</b><p>نرخ سرعت خزش و محدودیت کلیک در بخش «کنترل ریت‌لیمیت» قابل تنظیم است و همزمان روی افزونه و سرور اعمال می‌شود.</p></div></li></ol></section>
      <section className="panel settings-section"><PanelTitle title="کپچا و اعلان" subtitle="حل دستی، ادامه از همان نقطه" icon={AlertTriangle} /><div className="settings-note"><b>ابتدا «فعال‌کردن اعلان» و تست صدا را بزن.</b><p>در رادار، اجازهٔ اعلان مرورگر را بده و صدای سیستم را روشن نگه دار. وقتی کپچا دیده شود، همان سایت متوقف می‌شود؛ اعلان و صدا برای مراجعه به آن صفحه هستند.</p><p>پنل باید باز و دستگاه بیدار باشد. مرورگر بسته، حالت بی‌صدا یا محدودیت اعلان سیستم می‌تواند هشدار را متوقف کند.</p></div><div className="info-line"><span>کد تأیید و نشست سایت‌ها</span><b>فقط در مرورگر</b></div><div className="info-line"><span>پایگاه دادهٔ پنل</span><b dir="ltr">SQLite · local</b></div><div className="info-line"><span>تکراری‌ها</span><b>بررسی پیش از ذخیره</b></div></section></div>
    <div className="settings-grid settings-bottom"><section className="panel settings-section"><PanelTitle title="حفاظت داده و پشتیبان" subtitle="فایل پشتیبان را جای امن نگه دار" icon={Database}/><p className="settings-description">این فایل شامل بانک پنل محلی و داده‌های ثبت‌شدهٔ آن است؛ نشست‌های ورود Chrome و پایگاه جداگانهٔ همراه را شامل نمی‌شود. چون شماره‌ها در آن وجود دارند، آن را عمومی منتشر نکن.</p><a className="primary-button" href="/api/backup.sqlite"><Download size={17}/> دانلود پشتیبان پنل</a><p className="settings-description">حذف بانک و تاریخچه تأیید جداگانه دارد. عبارت «من تایید میکنم» برای پاک‌سازی کلی لازم است و آخرین پاک‌سازی بانک عمومی قابل بازیابی است.</p></section><section className="panel settings-section"><PanelTitle title="تنظیمات محافظتی فعال" subtitle="با کنترل کامل ریت‌لیمیت" icon={ShieldCheck}/>{[['محدودیت سرعت هوشمند', 'قابل کنترل در بخش ریت‌لیمیت همراه با جیتِر انسانی و بک‌آف ۴۲۹.'], ['توقف روی کپچا یا ورود لازم', 'بدون حل خودکار کپچا؛ ادامه پس از اقدام انسان با ذخیره صف.'], ['منابع عمومی با robots.txt', 'خزندهٔ صفحات عمومی قوانین دسترسی منبع را بررسی می‌کند.']].map(([title, text]) => <div className="setting-row" key={title}><div><b>{title}</b><span>{text}</span></div><span className="setting-enabled"><Check size={14}/> فعال</span></div>)}</section></div>
  </>;
}

function PanelTitle({ title, subtitle, icon: Icon, action }: { title: string; subtitle: string; icon: typeof Activity; action?: React.ReactNode }) {
  return <div className="panel-title"><div className="panel-title-icon"><Icon size={19} /></div><div><h3>{title}</h3><p>{subtitle}</p></div>{action && <div className="panel-action">{action}</div>}</div>;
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
      <div className="auto-discovery-card"><div><Globe2 size={22} /><span><b>منابع بازار ایران</b><small>شماره‌های منتشرشدهٔ عمومی بررسی می‌شوند؛ دیوار، شیپور، گوگل‌مپ و کتاب اول با افزونه اجرا می‌شوند.</small></span></div><div className="auto-source-row">{sources.map(source => <span className={`source-${source.id}`} key={source.id}><i />{source.label} · {source.capabilityLabel}</span>)}</div></div>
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
    <div className="modal-head"><div><span><Radar size={21} /></span><div><h2>پروژه اسکن جدید</h2><p>لینک هدف و محدوده جستجو را مشخص کن.</p></div></div><button type="button" aria-label="بستن پروژه جدید" onClick={onClose}><X size={21} /></button></div>
    <div className="form-body">
      {error && <div className="form-error"><AlertTriangle size={17} />{error}</div>}
      <label><span>نام پروژه <em>*</em></span><input required minLength={3} maxLength={100} value={form.name} onChange={(e) => update('name', e.target.value)} placeholder="مثلاً: خدمات صنعتی تهران" /></label>
      <label><span>لینک هدف <em>*</em></span><div className="input-icon"><Globe2 size={17} /><input required dir="ltr" type="url" value={form.targetUrl} onChange={(e) => update('targetUrl', e.target.value)} placeholder="https://example.com/category/..." /></div><small>صفحه دسته‌بندی، جستجو یا آگهی عمومی را وارد کن.</small></label>
      <div className="form-row"><label><span>منبع</span><div className="select-wrap"><select value={form.source} onChange={(e) => update('source', e.target.value)}><option value="auto">تشخیص خودکار</option><option value="divar">دیوار</option><option value="sheypoor">شیپور</option><option value="iran-tejarat">ایران تجارت</option><option value="niyazban">نیازبان</option><option value="generic">سایت عمومی</option></select><ChevronDown size={16} /></div></label><label><span>شهر هدف</span><input value={form.city} onChange={(e) => update('city', e.target.value)} placeholder="مثلاً تهران" /></label></div>
      <label><span>کلیدواژه‌ها</span><input value={form.keywords} onChange={(e) => update('keywords', e.target.value)} placeholder="کابینت، بازسازی، تولید" /><small>با ویرگول جدا کن؛ برای امتیازدهی کیفیت استفاده می‌شود.</small></label>
      <div className="form-row"><label><span>حداکثر صفحات</span><input type="number" min="1" max="200" value={form.maxPages} onChange={(e) => update('maxPages', Number(e.target.value))} /></label><label><span>حداقل فاصله درخواست (ms)</span><input type="number" min="1000" max="60000" step="1000" value={form.delayMs} onChange={(e) => update('delayMs', Number(e.target.value))} /><small>تاخیر بین درخواست‌ها برای احترام به سرور هدف.</small></label></div>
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
