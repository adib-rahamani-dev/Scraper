import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Download, RefreshCw, X } from 'lucide-react';
import { apiFetch } from './api-client';

interface SourceHealthItem {
  source: string;
  label: string;
  status: 'healthy' | 'degraded' | 'broken' | 'unknown';
  selectorVersion: string;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastErrorCode: string;
  lastErrorMessage: string;
  consecutiveFailures: number;
}

interface SourceHealthPayload {
  selectorRegistryVersion: string;
  brokenSources: SourceHealthItem[];
}

function formatFaDateTime(iso: string | null): string {
  if (!iso) return 'هنوز ثبت نشده';
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default function SourceHealthBanner({
  initialReport,
  onToast,
}: {
  initialReport?: SourceHealthPayload | null;
  onToast?: (kind: 'ok' | 'error', text: string) => void;
}) {
  const [report, setReport] = useState<SourceHealthPayload | null>(initialReport ?? null);
  const [dismissedKey, setDismissedKey] = useState<string>('');
  const [downloading, setDownloading] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<SourceHealthPayload>('/api/sources/health');
      setReport(data);
    } catch {
      // Silent: stale-connection banner handles offline state.
    }
  }, []);

  useEffect(() => {
    if (initialReport) return;
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(timer);
  }, [initialReport, load]);

  const broken = report?.brokenSources ?? [];
  const key = broken.map((s) => `${s.source}:${s.consecutiveFailures}`).join('|');
  if (!broken.length || dismissedKey === key) return null;

  async function downloadDiagnostics() {
    setDownloading(true);
    try {
      const res = await fetch('/api/diagnostics/export', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('دریافت گزارش عیب‌یابی ناموفق بود.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `lead-radar-diagnostics-${new Date().toISOString().slice(0, 10)}-redacted.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast?.('ok', 'گزارش عیب‌یابی بدون شماره تماس دانلود شد.');
    } catch (err) {
      onToast?.('error', err instanceof Error ? err.message : 'خطا در دانلود گزارش عیب‌یابی');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div
      className="source-broken-banner"
      role="alert"
      aria-live="assertive"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        padding: '12px 16px',
        marginBottom: '12px',
        borderRadius: '12px',
        border: '1px solid rgba(220, 38, 38, 0.35)',
        background: 'rgba(220, 38, 38, 0.08)',
        color: 'inherit',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', flex: '1 1 320px' }}>
        <AlertTriangle size={20} style={{ color: '#dc2626', flexShrink: 0, marginTop: '2px' }} />
        <div style={{ fontSize: '0.9rem', lineHeight: 1.65 }}>
          <strong>اختلال در خوانش {broken.length > 1 ? 'چند منبع' : 'یک منبع'}:</strong>{' '}
          {broken.map((src, idx) => (
            <span key={src.source}>
              {idx > 0 ? ' • ' : ''}
              <b>{src.label}</b> (آخرین موفقیت: {formatFaDateTime(src.lastSuccessAt)}، نسخهٔ الگو: <code>{src.selectorVersion}</code>
              {src.lastErrorMessage ? ` — ${src.lastErrorMessage}` : ''})
            </span>
          ))}
          <div style={{ fontSize: '0.82rem', opacity: 0.85 }}>
            ممکن است ساختار صفحه تغییر کرده باشد. گزارش عیب‌یابی (کاملاً بدون شماره تماس) را برای پشتیبانی ارسال کنید.
          </div>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <button type="button" className="ghost-button" onClick={() => void load()} title="بررسی دوباره">
          <RefreshCw size={15} /> بررسی دوباره
        </button>
        <button type="button" className="primary-button" disabled={downloading} onClick={() => void downloadDiagnostics()}>
          <Download size={15} /> {downloading ? 'در حال آماده‌سازی…' : 'گزارش عیب‌یابی (بدون شماره)'}
        </button>
        <button type="button" className="icon-btn" aria-label="بستن موقت هشدار" onClick={() => setDismissedKey(key)}>
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
