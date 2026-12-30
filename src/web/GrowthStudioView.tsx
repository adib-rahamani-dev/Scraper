import { useCallback, useEffect, useState } from 'react';
import { BarChart3, CheckCircle2, Download, Flame, GitMerge, Kanban, MessageSquare, Printer, RefreshCw, Sparkles, Target, Upload } from 'lucide-react';
import { apiFetch } from './api-client';
import { INDUSTRY_OUTREACH_TEMPLATES, type IndustryKey } from '../shared/outreach-library';

type Tab = 'digest' | 'duplicates' | 'crm' | 'templates' | 'funnel' | 'targeting' | 'import';

interface DigestItem {
  lead: { id: number; title: string; city: string; source: string; phoneMasked: string };
  score: number;
  tier: string;
  tierLabelFa: string;
  summaryFa: string;
}

interface DupPair {
  primaryId: number;
  duplicateId: number;
  confidence: number;
  reasonsFa: string[];
  primary: { title: string; city: string; source: string; score: number };
  duplicate: { title: string; city: string; source: string; score: number };
}

interface FunnelReport {
  bestRevenueSource: string | null;
  totals: { collected: number; contacted: number; replied: number; interested: number; won: number; totalRevenue: number };
  bySource: Array<{ key: string; collected: number; won: number; totalRevenue: number; roiPercent: number | null }>;
}

interface CrmPipeline {
  order: string[];
  stages: Record<string, { labelFa: string; count: number; totalDealValue: number }>;
}

interface NichePreset {
  id: string;
  labelFa: string;
  category: string;
  keywords: string[];
}

export default function GrowthStudioView({
  initialTab = 'digest',
  onToast,
}: {
  initialTab?: Tab;
  onToast?: (kind: 'ok' | 'error', text: string) => void;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [digest, setDigest] = useState<DigestItem[]>([]);
  const [dups, setDups] = useState<DupPair[]>([]);
  const [pipeline, setPipeline] = useState<CrmPipeline | null>(null);
  const [overdueCount, setOverdueCount] = useState(0);
  const [funnel, setFunnel] = useState<FunnelReport | null>(null);
  const [presets, setPresets] = useState<NichePreset[]>([]);
  const [industry, setIndustry] = useState<IndustryKey>('real_estate');
  const [bestTime, setBestTime] = useState('');
  const [csvInput, setCsvInput] = useState('');
  const [previewInfo, setPreviewInfo] = useState<{ newCount: number; duplicateCount: number; invalidCount: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadTab = useCallback(async (active: Tab) => {
    setBusy(true);
    try {
      if (active === 'digest') {
        const res = await apiFetch<{ items: DigestItem[] }>('/api/leads/scoring/digest?limit=20');
        setDigest(res.items ?? []);
      } else if (active === 'duplicates') {
        const res = await apiFetch<{ pairs: DupPair[] }>('/api/leads/duplicates');
        setDups(res.pairs ?? []);
      } else if (active === 'crm') {
        const [p, q] = await Promise.all([
          apiFetch<CrmPipeline>('/api/crm/pipeline'),
          apiFetch<{ overdueCount: number }>('/api/crm/reminders/today'),
        ]);
        setPipeline(p);
        setOverdueCount(q.overdueCount ?? 0);
      } else if (active === 'templates') {
        const bt = await apiFetch<{ bestWindowFa: string }>('/api/outreach/pro/best-time');
        setBestTime(bt.bestWindowFa ?? '');
      } else if (active === 'funnel') {
        const f = await apiFetch<FunnelReport>('/api/analytics/funnel');
        setFunnel(f);
      } else if (active === 'targeting') {
        const pr = await apiFetch<{ presets: NichePreset[] }>('/api/targeting/presets');
        setPresets(pr.presets ?? []);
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

  async function mergePair(pair: DupPair) {
    try {
      await apiFetch('/api/leads/merge', {
        method: 'POST',
        body: JSON.stringify({ primaryId: pair.primaryId, duplicateIds: [pair.duplicateId] }),
      });
      onToast?.('ok', 'سرنخ‌های تکراری بدون از دست رفتن تاریخچه ادغام شدند.');
      void loadTab('duplicates');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'ادغام ناموفق بود.');
    }
  }

  async function previewCsv() {
    if (!csvInput.trim()) return;
    try {
      const res = await apiFetch<{ newCount: number; duplicateCount: number; invalidCount: number }>('/api/import/preview', {
        method: 'POST',
        body: JSON.stringify({ format: 'csv', content: csvInput }),
      });
      setPreviewInfo(res);
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'بررسی CSV ناموفق بود.');
    }
  }

  async function commitCsv() {
    try {
      const res = await apiFetch<{ inserted: number; duplicateCount: number }>('/api/import/commit', {
        method: 'POST',
        body: JSON.stringify({ format: 'csv', content: csvInput }),
      });
      onToast?.('ok', `${res.inserted} سرنخ جدید ثبت شد (${res.duplicateCount} تکراری رد شد).`);
      setPreviewInfo(null);
      setCsvInput('');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'ثبت فایل ناموفق بود.');
    }
  }

  const tabs: Array<{ id: Tab; label: string; icon: typeof Flame }> = [
    { id: 'digest', label: '۲۰ سرنخ داغ امروز', icon: Flame },
    { id: 'duplicates', label: 'ادغام تکراری‌ها', icon: GitMerge },
    { id: 'crm', label: 'مینی‌CRM و پیگیری', icon: Kanban },
    { id: 'templates', label: 'الگوهای ایمن پیام', icon: MessageSquare },
    { id: 'funnel', label: 'قیف فروش و بازده', icon: BarChart3 },
    { id: 'targeting', label: 'پریست اصناف', icon: Target },
    { id: 'import', label: 'ایمپورت / اکسپورت پرو', icon: Upload },
  ];

  return (
    <div style={{ display: 'grid', gap: '14px' }}>
      <div className="panel" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Sparkles size={20} /> استودیو رشد و فروش (ارزش هسته)
          </h2>
          <p style={{ margin: '4px 0 0', opacity: 0.8, fontSize: '0.88rem' }}>
            امتیازدهی هوشمند، ادغام بدون حذف تاریخچه، قیف CRM، الگوهای پیام ایمن و تحلیل بازده واقعی منابع.
          </p>
        </div>
        <button type="button" className="ghost-button" disabled={busy} onClick={() => void loadTab(tab)}>
          <RefreshCw size={15} className={busy ? 'spin' : ''} /> به‌روزرسانی
        </button>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }} role="tablist" aria-label="ابزارهای رشد">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={active ? 'primary-button' : 'ghost-button'}
              onClick={() => setTab(t.id)}
            >
              <Icon size={15} /> {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'digest' && (
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>برترین سرنخ‌های امروز (بدون دادهٔ دمو)</h3>
          {digest.length === 0 ? (
            <p style={{ opacity: 0.78 }}>هنوز سرنخ واقعی برای امتیازدهی ثبت نشده است.</p>
          ) : (
            <div style={{ display: 'grid', gap: '8px' }}>
              {digest.map((item) => (
                <div key={item.lead.id} style={{ border: '1px solid rgba(148,163,184,0.22)', borderRadius: '10px', padding: '10px 12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <strong>{item.lead.title}</strong>
                    <span><b>{item.score}/100</b> · {item.tierLabelFa}</span>
                  </div>
                  <div style={{ fontSize: '0.84rem', opacity: 0.85, marginTop: '4px' }}>{item.summaryFa}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'duplicates' && (
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>جفت‌های مشکوک به تکراری بودن</h3>
          {dups.length === 0 ? (
            <p style={{ opacity: 0.78 }}><CheckCircle2 size={15} /> مورد تکراری مشکوکی در بانک پیدا نشد.</p>
          ) : (
            <div style={{ display: 'grid', gap: '10px' }}>
              {dups.map((pair) => (
                <div key={`${pair.primaryId}-${pair.duplicateId}`} style={{ border: '1px solid rgba(148,163,184,0.24)', borderRadius: '10px', padding: '12px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                  <div>
                    <div><strong>{pair.primary.title}</strong> ⇄ {pair.duplicate.title} ({pair.confidence}٪ شباهت)</div>
                    <small style={{ opacity: 0.8 }}>{pair.reasonsFa.join(' • ')}</small>
                  </div>
                  <button type="button" className="primary-button" onClick={() => void mergePair(pair)}>
                    <GitMerge size={14} /> ادغام امن (حفظ تاریخچه)
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'crm' && (
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
            <h3 style={{ marginTop: 0 }}>نمای قیف ۷ مرحله‌ای فروش (CRM)</h3>
            {overdueCount > 0 && <span style={{ color: '#dc2626', fontWeight: 700 }}>{overdueCount} پیگیری عقب‌افتاده!</span>}
          </div>
          {pipeline ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: '10px' }}>
              {pipeline.order.map((key) => {
                const st = pipeline.stages[key];
                if (!st) return null;
                return (
                  <div key={key} style={{ border: '1px solid rgba(148,163,184,0.25)', borderRadius: '10px', padding: '10px' }}>
                    <div style={{ fontSize: '0.82rem', opacity: 0.8 }}>{st.labelFa}</div>
                    <strong style={{ fontSize: '1.35rem', display: 'block', marginTop: '4px' }}>{st.count}</strong>
                    {st.totalDealValue > 0 && <small>{st.totalDealValue.toLocaleString('fa-IR')} تومان</small>}
                  </div>
                );
              })}
            </div>
          ) : (
            <p style={{ opacity: 0.78 }}>در حال بارگذاری قیف فروش…</p>
          )}
        </div>
      )}

      {tab === 'templates' && (
        <div className="panel" style={{ display: 'grid', gap: '10px' }}>
          <h3 style={{ marginTop: 0 }}>کتابخانهٔ الگوهای پیام فارسی (با تأیید انسانی و لغو دریافت)</h3>
          {bestTime && <small style={{ opacity: 0.85 }}>{bestTime}</small>}
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {([
              ['real_estate', 'املاک'],
              ['clinic', 'کلینیک'],
              ['shop', 'فروشگاه'],
              ['services', 'خدمات'],
              ['b2b', 'سازمانی B2B'],
            ] as Array<[IndustryKey, string]>).map(([k, lbl]) => (
              <button key={k} type="button" className={industry === k ? 'primary-button' : 'ghost-button'} onClick={() => setIndustry(k)}>{lbl}</button>
            ))}
          </div>
          <div style={{ display: 'grid', gap: '8px' }}>
            {INDUSTRY_OUTREACH_TEMPLATES.filter((t) => t.industry === industry).map((tpl) => (
              <div key={tpl.key} style={{ border: '1px solid rgba(148,163,184,0.22)', borderRadius: '10px', padding: '10px 12px' }}>
                <strong>{tpl.title}</strong>
                <p style={{ margin: '6px 0 0', fontSize: '0.88rem', lineHeight: 1.7 }}>{tpl.body}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'funnel' && (
        <div className="panel" style={{ display: 'grid', gap: '10px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <h3 style={{ margin: 0 }}>قیف فروش و پاسخ به «کدام منبع پول می‌سازد؟»</h3>
            <div style={{ display: 'flex', gap: '8px' }}>
              <a className="ghost-button" href="/api/analytics/weekly-report.xlsx"><Download size={14} /> گزارش Excel</a>
              <a className="ghost-button" href="/api/analytics/weekly-report.html" target="_blank" rel="noreferrer"><Printer size={14} /> گزارش چاپی / PDF</a>
            </div>
          </div>
          {funnel ? (
            <>
              <div>پربازده‌ترین منبع درآمدی: <strong>{funnel.bestRevenueSource ?? 'هنوز معاملهٔ موفقی ثبت نشده است'}</strong></div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '8px' }}>
                {[
                  ['جمع‌آوری', funnel.totals.collected],
                  ['تماس', funnel.totals.contacted],
                  ['پاسخ', funnel.totals.replied],
                  ['علاقه‌مند', funnel.totals.interested],
                  ['فروش (Won)', funnel.totals.won],
                ].map(([label, val]) => (
                  <div key={String(label)} style={{ border: '1px solid rgba(148,163,184,0.25)', borderRadius: '10px', padding: '10px', textAlign: 'center' }}>
                    <small>{label}</small>
                    <strong style={{ display: 'block', fontSize: '1.3rem' }}>{val}</strong>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p style={{ opacity: 0.78 }}>در حال بارگذاری آمار…</p>
          )}
        </div>
      )}

      {tab === 'targeting' && (
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>پریست اصناف پرمخاطب ایران</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
            {presets.map((pr) => (
              <div key={pr.id} style={{ border: '1px solid rgba(148,163,184,0.22)', borderRadius: '10px', padding: '10px 12px' }}>
                <strong>{pr.labelFa}</strong>
                <div style={{ fontSize: '0.82rem', opacity: 0.8, marginTop: '4px' }}>{pr.keywords.join('، ')}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'import' && (
        <div className="panel" style={{ display: 'grid', gap: '10px' }}>
          <h3 style={{ marginTop: 0 }}>ورود هوشمند CSV (با پیش‌نمایش تکراری‌ها) و خروجی چاپی/شیت</h3>
          <textarea
            rows={5}
            value={csvInput}
            onChange={(e) => setCsvInput(e.target.value)}
            placeholder="عنوان,شماره موبایل,شهر,صنف&#10;کلینیک نمونه,09000001001,تهران,کلینیک"
            style={{ width: '100%', borderRadius: '10px', padding: '10px', fontFamily: 'inherit' }}
          />
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button type="button" className="ghost-button" onClick={() => void previewCsv()}>پیش‌نمایش و تشخیص تکراری</button>
            {previewInfo && previewInfo.newCount > 0 && (
              <button type="button" className="primary-button" onClick={() => void commitCsv()}>ثبت {previewInfo.newCount} سرنخ جدید</button>
            )}
            <a className="ghost-button" href="/api/export/pro/sheets-csv"><Download size={14} /> خروجی Google Sheets</a>
            <a className="ghost-button" href="/api/export/pro/print-sheet.html" target="_blank" rel="noreferrer"><Printer size={14} /> برگه پیگیری چاپی</a>
          </div>
          {previewInfo && (
            <div style={{ fontSize: '0.88rem' }}>
              جدید: <b>{previewInfo.newCount}</b> · تکراری ردشده: <b>{previewInfo.duplicateCount}</b> · نامعتبر: <b>{previewInfo.invalidCount}</b>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
