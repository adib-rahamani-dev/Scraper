import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, Check, CheckCircle2, Copy, ExternalLink, LoaderCircle,
  Puzzle, RefreshCw, ShieldCheck, Wrench, X,
} from 'lucide-react';
import { browserCommand } from './browser-bridge';
import { extensionMatchesPanel } from '../shared/browser-mode';

export type HealthItemStatus = 'ok' | 'warn' | 'error';
export type SetupHealthItem = {
  id: string;
  labelFa: string;
  status: HealthItemStatus;
  detailFa: string;
  actionHintFa?: string;
};
export type SetupHealthReport = {
  overall: HealthItemStatus;
  expectedExtensionVersion: string;
  extensionDir: string;
  chromeDetected: boolean;
  chromePath: string;
  versionMismatch: boolean;
  needsRepair: boolean;
  items: SetupHealthItem[];
  checkedAt: string;
};

function ChromeExtensionsSvg({ step }: { step: 1 | 2 | 3 }) {
  return (
    <svg
      viewBox="0 0 360 110"
      className="guided-svg-diagram"
      role="img"
      aria-label={
        step === 1
          ? 'فعال‌کردن Developer mode در بالا سمت راست صفحه chrome://extensions'
          : step === 2
            ? 'کلیک روی دکمه Load unpacked و انتخاب پوشه افزونه'
            : 'کلیک روی دکمه Reload برای همگام‌سازی نسخه جدید افزونه'
      }
    >
      <rect x="2" y="2" width="356" height="106" rx="10" fill="#0f172a" stroke="#334155" strokeWidth="1.5" />
      <rect x="2" y="2" width="356" height="32" rx="10" fill="#1e293b" />
      <text x="16" y="22" fill="#e2e8f0" fontSize="11" fontFamily="Tahoma, sans-serif">Extensions</text>
      <text x="220" y="22" fill={step === 1 ? '#38bdf8' : '#94a3b8'} fontSize="10" fontFamily="Tahoma, sans-serif">Developer mode</text>
      <rect x="306" y="10" width="36" height="16" rx="8" fill={step === 1 ? '#22c55e' : '#475569'} />
      <circle cx={step === 1 ? '334' : '314'} cy="18" r="6" fill="#fff" />
      {step === 1 && (
        <g>
          <rect x="210" y="6" width="138" height="24" rx="6" fill="none" stroke="#38bdf8" strokeWidth="2" strokeDasharray="4 2" />
          <text x="180" y="66" textAnchor="middle" fill="#38bdf8" fontSize="12" fontWeight="bold" fontFamily="Tahoma, sans-serif">
            ۱. این کلید را روشن کنید
          </text>
          <text x="180" y="86" textAnchor="middle" fill="#94a3b8" fontSize="10" fontFamily="Tahoma, sans-serif">
            chrome://extensions ← Developer mode
          </text>
        </g>
      )}
      {step === 2 && (
        <g>
          <rect x="14" y="46" width="96" height="28" rx="6" fill="#4f46e5" stroke="#818cf8" strokeWidth="2" />
          <text x="62" y="64" textAnchor="middle" fill="#fff" fontSize="10.5" fontWeight="bold" fontFamily="Tahoma, sans-serif">Load unpacked</text>
          <rect x="120" y="46" width="92" height="28" rx="6" fill="#1e293b" stroke="#334155" />
          <text x="166" y="64" textAnchor="middle" fill="#94a3b8" fontSize="10" fontFamily="Tahoma, sans-serif">Pack extension</text>
          <text x="290" y="64" textAnchor="middle" fill="#38bdf8" fontSize="11" fontWeight="bold" fontFamily="Tahoma, sans-serif">۲. پوشه افزونه</text>
          <text x="180" y="94" textAnchor="middle" fill="#cbd5e1" fontSize="10" fontFamily="Tahoma, sans-serif">
            مسیر کپی‌شده را در پنجره انتخاب پوشه بچسبانید و Select Folder بزنید
          </text>
        </g>
      )}
      {step === 3 && (
        <g>
          <rect x="14" y="44" width="332" height="52" rx="8" fill="#1e293b" stroke="#334155" />
          <text x="28" y="66" fill="#f1f5f9" fontSize="11" fontWeight="bold" fontFamily="Tahoma, sans-serif">Lead Radar Studio Extension</text>
          <text x="28" y="83" fill="#94a3b8" fontSize="9.5" fontFamily="Tahoma, sans-serif">بررسی نسخه و اتصال زنده به 127.0.0.1:4300</text>
          <rect x="278" y="56" width="56" height="28" rx="6" fill="#059669" stroke="#34d399" strokeWidth="2" />
          <text x="306" y="74" textAnchor="middle" fill="#fff" fontSize="10.5" fontWeight="bold" fontFamily="Tahoma, sans-serif">Reload ↻</text>
        </g>
      )}
    </svg>
  );
}

export default function GuidedSetupModal({
  open,
  onClose,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  onToast?: (kind: 'ok' | 'error', text: string) => void;
}) {
  const [health, setHealth] = useState<SetupHealthReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState('');

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/setup/health');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'بررسی سلامت سیستم انجام نشد.');
      setHealth(data as SetupHealthReport);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در بررسی وضعیت نصب.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadHealth();
    const timer = window.setInterval(() => void loadHealth(), 5000);
    return () => window.clearInterval(timer);
  }, [open, loadHealth]);

  const copyPath = async () => {
    const p = health?.extensionDir || 'extension';
    try {
      await navigator.clipboard.writeText(p);
      setCopiedPath(true);
      onToast?.('ok', 'مسیر پوشه افزونه کپی شد.');
      window.setTimeout(() => setCopiedPath(false), 2000);
    } catch {
      onToast?.('error', 'مرورگر اجازه کپی نداد؛ مسیر را دستی کپی کنید.');
    }
  };

  const openChromeExtensions = async () => {
    try {
      const res = await fetch('/api/desktop/open-chrome', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: 'chrome://extensions/' }),
      });
      if (!res.ok) {
        await navigator.clipboard.writeText('chrome://extensions/').catch(() => {});
        onToast?.('ok', 'آدرس chrome://extensions/ کپی شد؛ آن را در نوار آدرس Chrome بچسبانید.');
      } else {
        onToast?.('ok', 'صفحه افزونه‌های Chrome باز شد.');
      }
    } catch {
      onToast?.('error', 'آدرس chrome://extensions/ را دستی در مرورگر Chrome باز کنید.');
    }
  };

  const autoPairAndRepair = async () => {
    setRepairing(true);
    setError('');
    setStatusMessage('در حال صدور کلید تازه و جفت‌سازی خودکار افزونه…');
    try {
      const installed = await browserCommand<{ connected: boolean; endpoint?: string; version?: string }>('status').catch(() => null);
      if (installed && health?.expectedExtensionVersion && installed.version && installed.version !== health.expectedExtensionVersion) {
        throw new Error(
          `افزونه نصب‌شده قدیمی است (نسخه ${installed.version} به‌جای ${health.expectedExtensionVersion}). در صفحه chrome://extensions دکمه Reload را بزنید و دوباره تلاش کنید.`,
        );
      }

      const repairRes = await fetch('/api/setup/repair-extension', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      const repairJson = await repairRes.json().catch(() => ({}));
      if (!repairRes.ok || !repairJson.token) {
        throw new Error(repairJson.error || 'تعمیر کلید جفت‌سازی انجام نشد.');
      }

      await browserCommand('configure', { token: repairJson.token });
      const verified = await browserCommand<{ connected: boolean; endpoint?: string }>('status');
      if (!extensionMatchesPanel(verified, typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:4300')) {
        throw new Error('جفت‌سازی هنوز تأیید نشده است؛ افزونه را Reload کنید و دوباره بزنید.');
      }
      setStatusMessage('✓ افزونه با موفقیت تعمیر و به همین پنل متصل شد!');
      onToast?.('ok', 'افزونه با موفقیت جفت‌سازی و متصل شد.');
      await loadHealth();
    } catch (err) {
      setStatusMessage('');
      setError(err instanceof Error ? err.message : 'افزونه هنوز در Chrome بارگذاری نشده است.');
    } finally {
      setRepairing(false);
    }
  };

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="نصب هدایت‌شده و بررسی سلامت سیستم">
      <div className="modal-card guided-setup-modal">
        <header className="modal-head">
          <div>
            <h3><Puzzle size={19} /> راه‌اندازی هدایت‌شده و بررسی سلامت سیستم</h3>
            <p>بدون نیاز به ترمینال یا تنظیمات پیچیده؛ وضعیت تمام اجزا با رنگ سبز/نارنجی/قرمز بررسی می‌شود.</p>
          </div>
          <button type="button" className="icon-btn" aria-label="بستن" onClick={onClose}>
            <X size={19} />
          </button>
        </header>

        {health?.versionMismatch && (
          <div className="form-error" role="alert" style={{ marginBottom: 12 }}>
            <AlertTriangle size={18} />
            <span>نسخه افزونه متصل‌شده با نسخه برنامه ({health.expectedExtensionVersion}) هم‌خوانی ندارد. روی دکمه <b>Reload</b> در chrome://extensions بزنید و سپس دکمه تعمیر خودکار را فشار دهید.</span>
          </div>
        )}

        {error && (
          <div className="form-error" role="alert" style={{ marginBottom: 12 }}>
            <AlertTriangle size={16} /> <span>{error}</span>
          </div>
        )}
        {statusMessage && (
          <div className="rate-limit-success" role="status" style={{ marginBottom: 12 }}>
            <CheckCircle2 size={16} /> <span>{statusMessage}</span>
          </div>
        )}

        {/* First-run Health Check Grid */}
        <section style={{ marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={17} /> چک‌لیست سلامت سیستم
            </strong>
            <button type="button" className="ghost-button" onClick={() => void loadHealth()} disabled={loading}>
              <RefreshCw size={14} className={loading ? 'spin' : ''} /> بررسی مجدد
            </button>
          </div>

          <div className="guided-health-grid">
            {(health?.items ?? []).map((item) => (
              <div key={item.id} className={`guided-health-item status-${item.status}`}>
                <div className="guided-health-top">
                  <span className={`health-dot ${item.status}`} />
                  <strong>{item.labelFa}</strong>
                  <em className={`status-pill ${item.status === 'ok' ? 'completed' : item.status === 'warn' ? 'paused' : 'failed'}`}>
                    {item.status === 'ok' ? 'سبز · سالم' : item.status === 'warn' ? 'نیاز به توجه' : 'خطا'}
                  </em>
                </div>
                <small>{item.detailFa}</small>
                {item.actionHintFa && <small className="guided-hint">{item.actionHintFa}</small>}
              </div>
            ))}
          </div>
        </section>

        {/* 3-Step Visual Extension Install Guide */}
        <section className="guided-steps-section">
          <h4 style={{ margin: '0 0 10px' }}>راهنمای تصویری نصب افزونه Chrome در ۳ کلیک</h4>
          <div className="guided-steps-grid">
            <div className="guided-step-card">
              <ChromeExtensionsSvg step={1} />
              <strong>قدم ۱: روشن‌کردن Developer mode</strong>
              <p>صفحه افزونه‌های کروم را باز کنید و کلید بالا سمت راست را روشن کنید.</p>
              <button type="button" className="ghost-button" onClick={() => void openChromeExtensions()}>
                <ExternalLink size={14} /> بازکردن chrome://extensions
              </button>
            </div>
            <div className="guided-step-card">
              <ChromeExtensionsSvg step={2} />
              <strong>قدم ۲: انتخاب پوشه افزونه</strong>
              <p>دکمه <b>Load unpacked</b> را بزنید و این مسیر را انتخاب کنید:</p>
              <div className="hwid-copy-strip" style={{ marginTop: 6 }}>
                <code dir="ltr" style={{ fontSize: 11 }}>{health?.extensionDir || 'extension'}</code>
                <button type="button" className="ghost-button" onClick={() => void copyPath()}>
                  {copiedPath ? <Check size={13} /> : <Copy size={13} />} {copiedPath ? 'کپی شد' : 'کپی'}
                </button>
              </div>
            </div>
            <div className="guided-step-card">
              <ChromeExtensionsSvg step={3} />
              <strong>قدم ۳: جفت‌سازی / تعمیر خودکار</strong>
              <p>اگر افزونه قدیمی بود ابتدا <b>Reload</b> بزنید، سپس دکمه زیر را فشار دهید:</p>
              <button type="button" className="primary-button" disabled={repairing} onClick={() => void autoPairAndRepair()}>
                {repairing ? <LoaderCircle size={15} className="spin" /> : <Wrench size={15} />}
                تعمیر و جفت‌سازی خودکار افزونه
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
