import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Download, HardDrive, KeyRound, ListChecks, Plug, Radar, RefreshCw, Server, Smartphone } from 'lucide-react';
import { apiFetch } from './api-client';

type Light = 'ok' | 'warn' | 'error';

interface HealthSnapshot {
  generatedAt: string;
  overall: Light;
  server: { status: Light; version: string; nodeVersion: string; platform: string; uptimeSeconds: number; memoryRssMb: number };
  companion: { status: Light; reachable: boolean; detail: string };
  extension: { status: Light; connected: boolean; version: string | null; transport: string };
  sources: { status: Light; healthy: number; degraded: number; broken: number; unknown: number };
  license: { status: Light; valid: boolean; plan: string; daysRemaining: number | null; expiringSoon: boolean; enforced: boolean };
  disk: { status: Light; dbSizeMb: number; freeMb: number | null; totalMb: number | null };
  queue: { status: Light; activeJobs: number; pendingJobs: number; byStatus: Record<string, number> };
}

interface LogEntry {
  at: string;
  level: string;
  component: string;
  event: string;
  message: string;
}

const lightStyle = (s: Light) => ({
  borderColor: s === 'ok' ? 'rgba(16,185,129,0.35)' : s === 'warn' ? 'rgba(245,158,11,0.4)' : 'rgba(220,38,38,0.45)',
  background: s === 'ok' ? 'rgba(16,185,129,0.06)' : s === 'warn' ? 'rgba(245,158,11,0.07)' : 'rgba(220,38,38,0.08)',
});

const lightBadge = (s: Light) => (s === 'ok' ? 'سالم' : s === 'warn' ? 'هشدار' : 'خطا');

export default function SystemHealthView({
  initialHealth,
  onToast,
}: {
  initialHealth?: HealthSnapshot | null;
  onToast?: (kind: 'ok' | 'error', text: string) => void;
}) {
  const [health, setHealth] = useState<HealthSnapshot | null>(initialHealth ?? null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(!initialHealth);
  const [downloading, setDownloading] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [h, l] = await Promise.all([
        apiFetch<HealthSnapshot>('/api/observability/health'),
        apiFetch<{ logs: LogEntry[] }>('/api/observability/logs?limit=50'),
      ]);
      setHealth(h);
      setLogs(l.logs ?? []);
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'دریافت وضعیت سلامت ممکن نشد.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    if (initialHealth) return;
    void loadAll();
  }, [initialHealth, loadAll]);

  async function exportSupportBundle() {
    setDownloading(true);
    try {
      const res = await fetch('/api/observability/support-bundle', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('ساخت بسته پشتیبانی ناموفق بود.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lead-radar-support-bundle-${new Date().toISOString().slice(0, 10)}-redacted.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast?.('ok', 'بسته پشتیبانی بدون شماره تماس دانلود شد.');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'خطا در دانلود بسته پشتیبانی');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      <div className="panel" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
        <div>
          <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Activity size={20} /> مرکز سلامت سیستم و گزارش‌های فنی
          </h2>
          <p style={{ margin: '6px 0 0', opacity: 0.8, fontSize: '0.9rem' }}>
            پایش زندهٔ سرور محلی، همراه پیام‌رسان، افزونه، منابع، لایسنس، دیسک و صف اجرا. خروجی پشتیبانی هیچ شماره تماسی ندارد.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="ghost-button" disabled={loading} onClick={() => void loadAll()}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} /> بررسی دوباره
          </button>
          <button type="button" className="primary-button" disabled={downloading} onClick={() => void exportSupportBundle()}>
            <Download size={15} /> {downloading ? 'در حال ساخت…' : 'دانلود بسته پشتیبانی (بدون شماره)'}
          </button>
        </div>
      </div>

      {!health && loading && <div className="panel">در حال بررسی سلامت اجزای سیستم…</div>}
      {!health && !loading && (
        <div className="panel" role="alert">
          <AlertTriangle size={18} /> اطلاعات سلامت بارگذاری نشد. دوباره تلاش کنید.
        </div>
      )}

      {health && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '12px' }}>
          {[
            { title: 'سرور محلی', icon: Server, status: health.server.status, line: `نسخه ${health.server.version} · حافظه ${health.server.memoryRssMb} MB` },
            { title: 'همراه پیام‌رسان', icon: Smartphone, status: health.companion.status, line: health.companion.detail },
            { title: 'افزونه کروم', icon: Plug, status: health.extension.status, line: health.extension.connected ? `متصل (${health.extension.version || 'نامشخص'})` : 'قطع — از نصب هدایت‌شده بررسی کنید' },
            { title: 'منابع استخراج', icon: Radar, status: health.sources.status, line: `سالم ${health.sources.healthy} · هشدار ${health.sources.degraded} · مختل ${health.sources.broken}` },
            { title: 'وضعیت لایسنس', icon: KeyRound, status: health.license.status, line: `طرح ${health.license.plan} · ${health.license.daysRemaining === null ? 'نامحدود/توسعه' : `${health.license.daysRemaining} روز باقی‌مانده`}` },
            { title: 'فضای دیسک و دیتابیس', icon: HardDrive, status: health.disk.status, line: `دیتابیس ${health.disk.dbSizeMb} MB${health.disk.freeMb !== null ? ` · آزاد ${health.disk.freeMb} MB` : ''}` },
            { title: 'صف اجرا', icon: ListChecks, status: health.queue.status, line: `فعال ${health.queue.activeJobs} · در انتظار ${health.queue.pendingJobs}` },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <div key={card.title} className="panel" style={{ border: '1px solid', ...lightStyle(card.status), margin: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                  <strong style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Icon size={16} /> {card.title}
                  </strong>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    {card.status === 'ok' ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                    {lightBadge(card.status)}
                  </span>
                </div>
                <div style={{ fontSize: '0.84rem', opacity: 0.85, lineHeight: 1.6 }}>{card.line}</div>
              </div>
            );
          })}
        </div>
      )}

      <div className="panel">
        <h3 style={{ marginTop: 0 }}>گزارش رویدادهای اخیر (بدون اطلاعات حساس)</h3>
        {logs.length === 0 ? (
          <p style={{ opacity: 0.75, fontSize: '0.9rem' }}>هنوز رویداد فنی ثبت نشده است.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'right', padding: '8px' }}>زمان</th>
                  <th style={{ textAlign: 'right', padding: '8px' }}>سطح</th>
                  <th style={{ textAlign: 'right', padding: '8px' }}>بخش</th>
                  <th style={{ textAlign: 'right', padding: '8px' }}>پیام</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((entry, idx) => (
                  <tr key={`${entry.at}-${idx}`} style={{ borderTop: '1px solid rgba(148,163,184,0.18)' }}>
                    <td style={{ padding: '7px 8px', direction: 'ltr', textAlign: 'right', whiteSpace: 'nowrap' }}>{entry.at.slice(0, 19).replace('T', ' ')}</td>
                    <td style={{ padding: '7px 8px' }}>{entry.level}</td>
                    <td style={{ padding: '7px 8px' }}>{entry.component}</td>
                    <td style={{ padding: '7px 8px' }}>{entry.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
