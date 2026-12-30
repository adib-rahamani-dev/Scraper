import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Download, Flame, Gauge, RefreshCw, ShieldCheck, Smartphone, Trophy } from 'lucide-react';
import { apiFetch } from './api-client';

type Tab = 'motivation' | 'mobile' | 'playbooks' | 'compliance' | 'performance';

interface MotivationData {
  cards: { todayLeads: number; yesterdayLeads: number; weekLeads: number; todayContacted: number; weekWon: number };
  streakDays: number;
  progress: { dailyLeadsPct: number; dailyContactedPct: number; weeklyWonPct: number };
  leaderboard: Array<{ source: string; collected: number; won: number; revenue: number }>;
  nextBestAction: { titleFa: string; detailFa: string };
}

interface PlaybookItem {
  id: string;
  version: string;
  name: string;
  descriptionFa: string;
  steps: Array<{ step: number; delayDays: number }>;
}

interface ComplianceOverview {
  optOutCount: number;
  retention: { retentionDays: number; autoPurgeEnabled: boolean };
  byConsent: Array<{ consent_basis: string; count: number }>;
}

interface PerfStatus {
  memory: { rssMb: number; heapUsedMb: number; maxRssMb: number; pressure: string };
  leadsIndexes: string[];
}

export default function RetentionHubView({
  initialTab = 'motivation',
  onToast,
}: {
  initialTab?: Tab;
  onToast?: (kind: 'ok' | 'error', text: string) => void;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [busy, setBusy] = useState(false);

  const [motivation, setMotivation] = useState<MotivationData | null>(null);
  const [pairCode, setPairCode] = useState<{ code: string; role: string; expiresAt: string } | null>(null);
  const [pairRole, setPairRole] = useState<'viewer' | 'operator'>('viewer');
  const [playbooks, setPlaybooks] = useState<PlaybookItem[]>([]);
  const [compliance, setCompliance] = useState<ComplianceOverview | null>(null);
  const [perf, setPerf] = useState<PerfStatus | null>(null);

  const loadTab = useCallback(async (active: Tab) => {
    setBusy(true);
    try {
      if (active === 'motivation') setMotivation(await apiFetch<MotivationData>('/api/dashboard/motivation'));
      else if (active === 'playbooks') {
        const res = await apiFetch<{ playbooks: PlaybookItem[] }>('/api/playbooks');
        setPlaybooks(res.playbooks ?? []);
      } else if (active === 'compliance') {
        setCompliance(await apiFetch<ComplianceOverview>('/api/compliance/overview'));
      } else if (active === 'performance') {
        setPerf(await apiFetch<PerfStatus>('/api/performance/status'));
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

  async function generateCode() {
    try {
      const res = await apiFetch<{ code: string; role: string; expiresAt: string }>('/api/mobile/pairing-code', {
        method: 'POST',
        body: JSON.stringify({ role: pairRole }),
      });
      setPairCode(res);
      onToast?.('ok', 'کد جفت‌سازی یک‌بارمصرف ۵ دقیقه‌ای ساخته شد.');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'ساخت کد ممکن نشد.');
    }
  }

  const tabs: Array<{ id: Tab; label: string; icon: typeof Flame }> = [
    { id: 'motivation', label: 'انگیزه و اهداف', icon: Trophy },
    { id: 'mobile', label: 'همراه موبایل (PWA)', icon: Smartphone },
    { id: 'playbooks', label: 'پلی‌بوک‌های محلی', icon: BookOpen },
    { id: 'compliance', label: 'رضایت و حذف داده', icon: ShieldCheck },
    { id: 'performance', label: 'کارایی و حافظه', icon: Gauge },
  ];

  return (
    <div style={{ display: 'grid', gap: '14px' }}>
      <div className="panel" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Flame size={20} /> مرکز نگه‌داشت، موبایل و انطباق
          </h2>
          <p style={{ margin: '4px 0 0', opacity: 0.8, fontSize: '0.88rem' }}>
            آمار انگیزشی کاملاً واقعی (بدون عدد ساختگی)، جفت‌سازی امن موبایل روی شبکه محلی، پلی‌بوک‌های JSON، حقوق داده و پایش حافظه.
          </p>
        </div>
        <button type="button" className="ghost-button" disabled={busy} onClick={() => void loadTab(tab)}>
          <RefreshCw size={15} className={busy ? 'spin' : ''} /> به‌روزرسانی
        </button>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }} role="tablist" aria-label="بخش‌های نگه‌داشت">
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

      {tab === 'motivation' && (
        <div className="panel" style={{ display: 'grid', gap: '12px' }}>
          <h3 style={{ margin: 0 }}>اقدام بعدی و آمار واقعی امروز</h3>
          {motivation ? (
            <>
              <div style={{ border: '1px solid rgba(99,102,241,0.35)', borderRadius: '10px', padding: '12px', background: 'rgba(99,102,241,0.08)' }}>
                <strong>{motivation.nextBestAction.titleFa}</strong>
                <div style={{ fontSize: '0.86rem', opacity: 0.88, marginTop: '4px' }}>{motivation.nextBestAction.detailFa}</div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '8px' }}>
                {[
                  ['امروز', motivation.cards.todayLeads],
                  ['دیروز', motivation.cards.yesterdayLeads],
                  ['۷ روز اخیر', motivation.cards.weekLeads],
                  ['تداوم (روز)', motivation.streakDays],
                  ['فروش هفته', motivation.cards.weekWon],
                ].map(([lbl, val]) => (
                  <div key={String(lbl)} style={{ border: '1px solid rgba(148,163,184,0.22)', borderRadius: '10px', padding: '10px', textAlign: 'center' }}>
                    <small>{lbl}</small>
                    <strong style={{ display: 'block', fontSize: '1.25rem' }}>{val}</strong>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p style={{ opacity: 0.78 }}>در حال بارگذاری آمار واقعی…</p>
          )}
        </div>
      )}

      {tab === 'mobile' && (
        <div className="panel" style={{ display: 'grid', gap: '10px' }}>
          <h3 style={{ margin: 0 }}>جفت‌سازی همراه موبایل (PWA نصب‌پذیر در شبکه محلی)</h3>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <select value={pairRole} onChange={(e) => setPairRole(e.target.value as 'viewer' | 'operator')} style={{ padding: '8px', borderRadius: '8px' }}>
              <option value="viewer">فقط مشاهده صف امروز</option>
              <option value="operator">مشاهده و ثبت انجام پیگیری</option>
            </select>
            <button type="button" className="primary-button" onClick={() => void generateCode()}>ساخت کد جفت‌سازی ۶ رقمی</button>
          </div>
          {pairCode && (
            <div style={{ fontSize: '1.5rem', fontWeight: 800, letterSpacing: '4px', direction: 'ltr', textAlign: 'center', padding: '12px', border: '1px dashed rgba(99,102,241,0.5)', borderRadius: '10px' }}>
              {pairCode.code}
            </div>
          )}
        </div>
      )}

      {tab === 'playbooks' && (
        <div className="panel" style={{ display: 'grid', gap: '10px' }}>
          <h3 style={{ margin: 0 }}>بسته‌های پلی‌بوک آماده (ذخیره و انتقال محلی با JSON)</h3>
          {playbooks.map((pb) => (
            <div key={pb.id} style={{ border: '1px solid rgba(148,163,184,0.22)', borderRadius: '10px', padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <div>
                <strong>{pb.name}</strong> <small>(v{pb.version} · {pb.steps.length} مرحله)</small>
                <div style={{ fontSize: '0.84rem', opacity: 0.8 }}>{pb.descriptionFa}</div>
              </div>
              <a className="ghost-button" href={`/api/playbooks/${pb.id}/export`}><Download size={14} /> دانلود JSON</a>
            </div>
          ))}
        </div>
      )}

      {tab === 'compliance' && (
        <div className="panel" style={{ display: 'grid', gap: '10px' }}>
          <h3 style={{ margin: 0 }}>مرکز کیفیت، مبنای رضایت و حقوق داده</h3>
          {compliance ? (
            <>
              <div>تعداد شماره‌های لیست سیاه (لغو دریافت): <b>{compliance.optOutCount}</b> · نگهداری داده: <b>{compliance.retention.retentionDays} روز</b></div>
              <small>برای هر سرنخ امکان خروجی کامل JSON (Export My Data) و حذف دائمی با ثبت گواهی بدون شماره (Delete My Data) فعال است.</small>
            </>
          ) : (
            <p style={{ opacity: 0.78 }}>در حال بارگذاری وضعیت انطباق…</p>
          )}
        </div>
      )}

      {tab === 'performance' && (
        <div className="panel" style={{ display: 'grid', gap: '10px' }}>
          <h3 style={{ margin: 0 }}>پایش حافظه و ایندکس‌های بانک داده (مناسب ۱۰۰٬۰۰۰+ سرنخ)</h3>
          {perf ? (
            <>
              <div>حافظه RSS: <b>{perf.memory.rssMb} MB</b> / {perf.memory.maxRssMb} MB · Heap: <b>{perf.memory.heapUsedMb} MB</b></div>
              <small>ایندکس‌های فعال جدول سرنخ: <code>{perf.leadsIndexes.join(', ')}</code></small>
            </>
          ) : (
            <p style={{ opacity: 0.78 }}>در حال بارگذاری وضعیت کارایی…</p>
          )}
        </div>
      )}
    </div>
  );
}
