import { useCallback, useEffect, useState } from 'react';
import { Bot, Building2, Calendar, Eye, RefreshCw, ShieldCheck, Users, Webhook, Workflow } from 'lucide-react';
import { apiFetch } from './api-client';

type Tab = 'team' | 'competitors' | 'ai' | 'automations' | 'integrations' | 'workspaces';

interface TeamMember {
  id: number;
  name: string;
  role: 'admin' | 'operator' | 'viewer';
  active: number;
}

interface CompetitorBrief {
  watchedCount: number;
  priceChanges: number;
  offerChanges: number;
  highlightsFa: string[];
}

interface AiStatus {
  enabled: boolean;
  keyConfigured: boolean;
  keyFingerprint: string;
  privacyNoticeFa: string;
  costNoticeFa: string;
}

interface AutoRule {
  id: number;
  name: string;
  paused: number;
  auto_send_allowed: number;
  daily_cap: number;
  description_fa: string;
}

interface WorkspaceRow {
  id: number;
  name: string;
  branch_code: string;
  city: string;
  is_default: number;
  assigned_leads_count: number;
}

export default function ProTeamStudioView({
  initialTab = 'team',
  onToast,
}: {
  initialTab?: Tab;
  onToast?: (kind: 'ok' | 'error', text: string) => void;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [busy, setBusy] = useState(false);

  const [members, setMembers] = useState<TeamMember[]>([]);
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<'operator' | 'viewer' | 'admin'>('operator');

  const [brief, setBrief] = useState<CompetitorBrief | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [aiConsent, setAiConsent] = useState(false);
  const [aiKeyInput, setAiKeyInput] = useState('');

  const [rules, setRules] = useState<AutoRule[]>([]);
  const [whEnabled, setWhEnabled] = useState(false);
  const [whUrl, setWhUrl] = useState('');

  const [workspaces, setWorkspaces] = useState<WorkspaceRow[]>([]);
  const [sharedBlacklistCount, setSharedBlacklistCount] = useState(0);
  const [newWsName, setNewWsName] = useState('');
  const [newWsCode, setNewWsCode] = useState('');
  const [newWsCity, setNewWsCity] = useState('');

  const loadTab = useCallback(async (active: Tab) => {
    setBusy(true);
    try {
      if (active === 'team') {
        const res = await apiFetch<{ members: TeamMember[] }>('/api/team/overview');
        setMembers(res.members ?? []);
      } else if (active === 'competitors') {
        setBrief(await apiFetch<CompetitorBrief>('/api/competitors/weekly-brief'));
      } else if (active === 'ai') {
        const st = await apiFetch<AiStatus>('/api/ai/status');
        setAiStatus(st);
      } else if (active === 'automations') {
        const res = await apiFetch<{ rules: AutoRule[] }>('/api/automations/rules');
        setRules(res.rules ?? []);
      } else if (active === 'integrations') {
        const wh = await apiFetch<{ enabled: boolean; targetUrl: string }>('/api/integrations/webhook');
        setWhEnabled(wh.enabled);
        setWhUrl(wh.targetUrl);
      } else if (active === 'workspaces') {
        const res = await apiFetch<{ workspaces: WorkspaceRow[]; sharedBlacklistCount: number }>('/api/workspaces');
        setWorkspaces(res.workspaces ?? []);
        setSharedBlacklistCount(res.sharedBlacklistCount ?? 0);
      }
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'بارگذاری اطلاعات ناموفق بود.');
    } finally {
      setBusy(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadTab(tab);
  }, [tab, loadTab]);

  async function addMember() {
    if (!newMemberName.trim()) return;
    try {
      await apiFetch('/api/team/members', {
        method: 'POST',
        body: JSON.stringify({ name: newMemberName.trim(), role: newMemberRole }),
      });
      setNewMemberName('');
      onToast?.('ok', 'عضو جدید تیم با موفقیت اضافه شد.');
      void loadTab('team');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'افزودن عضو ناموفق بود.');
    }
  }

  async function saveAiConfig(enabled: boolean) {
    try {
      await apiFetch('/api/ai/config', {
        method: 'POST',
        body: JSON.stringify({ enabled, privacyConsentAccepted: aiConsent || !enabled, apiKey: aiKeyInput.trim() || undefined }),
      });
      setAiKeyInput('');
      onToast?.('ok', enabled ? 'دستیار هوش مصنوعی با کلید رمزنگاری‌شده فعال شد.' : 'دستیار هوش مصنوعی خاموش شد.');
      void loadTab('ai');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'ذخیره تنظیمات هوش مصنوعی ناموفق بود.');
    }
  }

  async function toggleRule(rule: AutoRule) {
    try {
      await apiFetch(`/api/automations/rules/${rule.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ paused: !rule.paused }),
      });
      onToast?.('ok', rule.paused ? 'قانون دوباره فعال شد.' : 'قانون متوقف (Pause) شد.');
      void loadTab('automations');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'تغییر وضعیت قانون ناموفق بود.');
    }
  }

  async function saveWebhook() {
    try {
      await apiFetch('/api/integrations/webhook', {
        method: 'POST',
        body: JSON.stringify({ enabled: whEnabled, targetUrl: whUrl.trim() }),
      });
      onToast?.('ok', 'تنظیمات وب‌هوک امضاشده ذخیره شد.');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'ذخیره وب‌هوک ناموفق بود.');
    }
  }

  async function createWorkspace() {
    try {
      await apiFetch('/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({ name: newWsName.trim(), branchCode: newWsCode.trim(), city: newWsCity.trim() }),
      });
      setNewWsName('');
      setNewWsCode('');
      setNewWsCity('');
      onToast?.('ok', 'شعبه / فضای کاری جدید ساخته شد.');
      void loadTab('workspaces');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'ساخت شعبه ناموفق بود.');
    }
  }

  const tabs: Array<{ id: Tab; label: string; icon: typeof Users }> = [
    { id: 'team', label: 'تیم و نقش‌ها', icon: Users },
    { id: 'competitors', label: 'رصد رقبا', icon: Eye },
    { id: 'ai', label: 'دستیار AI (اختیاری)', icon: Bot },
    { id: 'automations', label: 'اتوماسیون ایمن', icon: Workflow },
    { id: 'integrations', label: 'وب‌هوک و تقویم', icon: Webhook },
    { id: 'workspaces', label: 'شعب و شهرها', icon: Building2 },
  ];

  return (
    <div style={{ display: 'grid', gap: '14px' }}>
      <div className="panel" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShieldCheck size={20} /> استودیو پرو و تیمی
          </h2>
          <p style={{ margin: '4px 0 0', opacity: 0.8, fontSize: '0.88rem' }}>
            مدیریت تیم (شبکه محلی امن)، رصد عمومی رقبا، هوش مصنوعی اختیاری BYO Key، اتوماسیون با گاردریل، اتصالات امضاشده و شعب چندگانه.
          </p>
        </div>
        <button type="button" className="ghost-button" disabled={busy} onClick={() => void loadTab(tab)}>
          <RefreshCw size={15} className={busy ? 'spin' : ''} /> به‌روزرسانی
        </button>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }} role="tablist" aria-label="بخش‌های پرو و تیمی">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button key={t.id} type="button" role="tab" aria-selected={active} className={active ? 'primary-button' : 'ghost-button'} onClick={() => setTab(t.id)}>
              <Icon size={15} /> {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'team' && (
        <div className="panel" style={{ display: 'grid', gap: '12px' }}>
          <h3 style={{ margin: 0 }}>حالت تیمی (بدون همگام‌سازی ابری — شبکه محلی)</h3>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <input value={newMemberName} onChange={(e) => setNewMemberName(e.target.value)} placeholder="نام همکار" style={{ padding: '8px', borderRadius: '8px' }} />
            <select value={newMemberRole} onChange={(e) => setNewMemberRole(e.target.value as 'operator' | 'viewer' | 'admin')} style={{ padding: '8px', borderRadius: '8px' }}>
              <option value="operator">اپراتور فروش</option>
              <option value="viewer">بیننده (فقط خواندنی)</option>
              <option value="admin">مدیر تیم</option>
            </select>
            <button type="button" className="primary-button" onClick={() => void addMember()}>افزودن عضو</button>
          </div>
          {members.length === 0 ? (
            <p style={{ opacity: 0.78 }}>هنوز عضوی تعریف نشده است. برای جلوگیری از تماس تکراری و تقسیم چرخشی، اعضای تیم را اضافه کنید.</p>
          ) : (
            <div style={{ display: 'grid', gap: '8px' }}>
              {members.map((m) => (
                <div key={m.id} style={{ border: '1px solid rgba(148,163,184,0.24)', borderRadius: '10px', padding: '10px 12px', display: 'flex', justifyContent: 'space-between' }}>
                  <strong>{m.name}</strong>
                  <span>{m.role === 'admin' ? 'مدیر' : m.role === 'operator' ? 'اپراتور' : 'بیننده'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'competitors' && (
        <div className="panel" style={{ display: 'grid', gap: '10px' }}>
          <h3 style={{ margin: 0 }}>خلاصهٔ هفتگی بازار و رقبا (داده عمومی)</h3>
          {brief ? (
            <>
              <div>تحت پایش: <b>{brief.watchedCount}</b> · تغییر قیمت: <b>{brief.priceChanges}</b> · تغییر پیشنهاد: <b>{brief.offerChanges}</b></div>
              <ul>{brief.highlightsFa.map((h, i) => <li key={i}>{h}</li>)}</ul>
            </>
          ) : (
            <p style={{ opacity: 0.78 }}>در حال بارگذاری گزارش هفتگی…</p>
          )}
        </div>
      )}

      {tab === 'ai' && (
        <div className="panel" style={{ display: 'grid', gap: '10px' }}>
          <h3 style={{ margin: 0 }}>دستیار هوش مصنوعی (خاموش به‌صورت پیش‌فرض · کلید شخصی BYO)</h3>
          <p style={{ margin: 0, fontSize: '0.86rem', opacity: 0.85 }}>{aiStatus?.privacyNoticeFa}</p>
          <p style={{ margin: 0, fontSize: '0.84rem', opacity: 0.8 }}>{aiStatus?.costNoticeFa}</p>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <input type="checkbox" checked={aiConsent} onChange={(e) => setAiConsent(e.target.checked)} />
            اطلاعیه حریم خصوصی و محاسبه مستقیم هزینه روی کلید شخصی خود را می‌پذیرم.
          </label>
          <input type="password" dir="ltr" value={aiKeyInput} onChange={(e) => setAiKeyInput(e.target.value)} placeholder="کلید API شخصی (ذخیره رمزنگاری‌شده AES-256-GCM)" style={{ padding: '8px', borderRadius: '8px' }} />
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" className="primary-button" onClick={() => void saveAiConfig(true)}>فعال‌سازی ایمن</button>
            <button type="button" className="ghost-button" onClick={() => void saveAiConfig(false)}>خاموش کردن</button>
          </div>
          {aiStatus?.keyConfigured && <small>اثر انگشت کلید رمزنگاری‌شده: <code>{aiStatus.keyFingerprint}</code></small>}
        </div>
      )}

      {tab === 'automations' && (
        <div className="panel" style={{ display: 'grid', gap: '10px' }}>
          <h3 style={{ margin: 0 }}>قوانین اتوماسیون با گاردریل (همه با تأیید انسانی)</h3>
          {rules.map((rl) => (
            <div key={rl.id} style={{ border: '1px solid rgba(148,163,184,0.24)', borderRadius: '10px', padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <div>
                <strong>{rl.name}</strong>
                <div style={{ fontSize: '0.84rem', opacity: 0.82 }}>{rl.description_fa} (سقف روزانه: {rl.daily_cap})</div>
              </div>
              <button type="button" className={rl.paused ? 'primary-button' : 'ghost-button'} onClick={() => void toggleRule(rl)}>
                {rl.paused ? 'ازسرگیری' : 'توقف موقت'}
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === 'integrations' && (
        <div className="panel" style={{ display: 'grid', gap: '10px' }}>
          <h3 style={{ margin: 0 }}>وب‌هوک امضاشده (HMAC-SHA256)، تقویم ICS و API محلی</h3>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <input type="checkbox" checked={whEnabled} onChange={(e) => setWhEnabled(e.target.checked)} />
            ارسال وب‌هوک خروجی فعال شود (پیش‌فرض: خاموش)
          </label>
          <input dir="ltr" value={whUrl} onChange={(e) => setWhUrl(e.target.value)} placeholder="https://hooks.zapier.com/..." style={{ padding: '8px', borderRadius: '8px' }} />
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" className="primary-button" onClick={() => void saveWebhook()}>ذخیره وب‌هوک</button>
            <a className="ghost-button" href="/api/integrations/reminders.ics"><Calendar size={14} /> دانلود یادآوری‌های تقویم (.ics)</a>
            <a className="ghost-button" href="/api/integrations/docs" target="_blank" rel="noreferrer">مستندات REST API</a>
          </div>
        </div>
      )}

      {tab === 'workspaces' && (
        <div className="panel" style={{ display: 'grid', gap: '10px' }}>
          <h3 style={{ margin: 0 }}>شعب و فضاهای کاری چندشهری (لیست سیاه مشترک: {sharedBlacklistCount} شماره)</h3>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <input value={newWsName} onChange={(e) => setNewWsName(e.target.value)} placeholder="نام شعبه" style={{ padding: '8px', borderRadius: '8px' }} />
            <input dir="ltr" value={newWsCode} onChange={(e) => setNewWsCode(e.target.value)} placeholder="branch-code" style={{ padding: '8px', borderRadius: '8px' }} />
            <input value={newWsCity} onChange={(e) => setNewWsCity(e.target.value)} placeholder="شهر (اختیاری)" style={{ padding: '8px', borderRadius: '8px' }} />
            <button type="button" className="primary-button" onClick={() => void createWorkspace()}>ساخت شعبه</button>
          </div>
          <div style={{ display: 'grid', gap: '8px' }}>
            {workspaces.map((ws) => (
              <div key={ws.id} style={{ border: '1px solid rgba(148,163,184,0.24)', borderRadius: '10px', padding: '10px 12px', display: 'flex', justifyContent: 'space-between' }}>
                <strong>{ws.name} {ws.city ? `(${ws.city})` : ''}</strong>
                <small>{ws.assigned_leads_count} سرنخ منتسب · کد <code>{ws.branch_code}</code></small>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
