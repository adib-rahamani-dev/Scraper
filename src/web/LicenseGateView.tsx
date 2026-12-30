import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Copy, KeyRound, LoaderCircle, ShieldCheck, Sparkles } from 'lucide-react';
import { buildPersianPurchaseMessage, type PlanEntitlements } from '../shared/plans';
import { APP_VERSION } from '../shared/app-version';

export type LicenseSnapshot = {
  enforced: boolean;
  valid: boolean;
  code: string;
  reason: string;
  hwidCode: string;
  hwidHash: string;
  plan: string;
  normalizedPlan?: string;
  entitlements?: PlanEntitlements;
  customer: string;
  licenseId: string;
  issuedAt: string | null;
  expiresAt: string | null;
  daysRemaining: number | null;
  features: string[];
};

const planLabels: Record<string, string> = {
  dev: 'محیط توسعه',
  trial: 'آزمایشی (Trial)',
  basic: 'پایه (Basic)',
  standard: 'پایه (Basic)',
  pro: 'حرفه‌ای (Pro)',
  team: 'تیمی (Team)',
  enterprise: 'تیمی (Team)',
};

export function LicenseGateScreen({
  initialLicense,
  onActivated,
}: {
  initialLicense: LicenseSnapshot | null;
  onActivated: () => void;
}) {
  const [license, setLicense] = useState<LicenseSnapshot | null>(initialLicense);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialLicense?.reason || '');
  const [copied, setCopied] = useState(false);
  const [trialCopied, setTrialCopied] = useState(false);

  useEffect(() => {
    if (initialLicense) return;
    let alive = true;
    void fetch('/api/license/status')
      .then((r) => r.json())
      .then((data: LicenseSnapshot) => {
        if (!alive) return;
        setLicense(data);
        if (!data.valid) setError(data.reason);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [initialLicense]);

  const fullHwid = license?.hwidHash ? `LRHW-${license.hwidHash}` : '';

  const copyHwid = async () => {
    if (!fullHwid) return;
    try {
      await navigator.clipboard.writeText(fullHwid);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* ignore */ }
  };

  const requestTrial = async () => {
    const msg = buildPersianPurchaseMessage({
      intent: 'trial',
      plan: 'trial',
      trialDays: 7,
      hwidHash: license?.hwidHash,
      hwidCode: license?.hwidCode,
      version: APP_VERSION,
    });
    try {
      await navigator.clipboard.writeText(msg);
      setTrialCopied(true);
      setTimeout(() => setTrialCopied(false), 3000);
    } catch { /* ignore */ }
  };

  const activate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/license/activate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'کد لایسنس تایید نشد.');
      onActivated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در فعال‌سازی لایسنس');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login-page license-gate-page">
      <form className="login-card license-gate-card" onSubmit={activate}>
        <div className="brand-mark">
          <KeyRound size={28} />
        </div>
        <h1>فعال‌سازی لایسنس رادار سرنخ</h1>
        <p>این نسخه به قفل سخت‌افزاری مجهز است. اگر هنوز لایسنس ندارید، درخواست لایسنس آزمایشی ۷ روزه رایگان ارسال کنید.</p>

        <div className="hwid-box">
          <div className="hwid-box-head">
            <span>کد سخت‌افزاری دستگاه (<bdi dir="ltr">{license?.hwidCode || '…'}</bdi>)</span>
            <button type="button" className="ghost-button mini-copy-btn" onClick={() => void copyHwid()} disabled={!fullHwid}>
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'کپی شد' : 'کپی کد'}
            </button>
          </div>
          <code dir="ltr">{fullHwid || '...'}</code>
        </div>

        <label htmlFor="license-token-input">کلید لایسنس (LR1....)</label>
        <textarea
          id="license-token-input"
          dir="ltr"
          rows={4}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="LR1.eyJ2Ijox..."
          required
        />

        {error && (
          <span className="login-error" role="alert">
            <AlertTriangle size={15} /> {error}
          </span>
        )}

        <button className="primary-button" type="submit" disabled={busy || !token.trim()}>
          {busy ? <LoaderCircle className="spin" size={18} /> : <ShieldCheck size={18} />}
          تایید و فعال‌سازی برنامه
        </button>

        <button type="button" className="ghost-button" onClick={() => void requestTrial()} disabled={!fullHwid}>
          {trialCopied ? <Check size={16} /> : <Sparkles size={16} />}
          {trialCopied ? 'متن درخواست تست ۷ روزه کپی شد! به فروش بفرستید' : 'درخواست لایسنس آزمایشی ۷ روزه رایگان'}
        </button>
        <small>کد لایسنس به امضای دیجیتال و سخت‌افزار این کامپیوتر متصل می‌شود.</small>
      </form>
    </main>
  );
}

export function LicenseSettingsCard({ onToast, onLicenseChanged }: { onToast: (kind: 'ok' | 'error', text: string) => void; onLicenseChanged?: (lic: LicenseSnapshot) => void }) {
  const [license, setLicense] = useState<LicenseSnapshot | null>(null);
  const [newToken, setNewToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    try {
      const res = await fetch('/api/license/status');
      if (res.ok) {
        const data = (await res.json()) as LicenseSnapshot;
        setLicense(data);
        onLicenseChanged?.(data);
      }
    } catch { /* ignore */ }
  };

  useEffect(() => {
    void load();
  }, []);

  const fullHwid = license?.hwidHash ? `LRHW-${license.hwidHash}` : '';

  const activate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newToken.trim()) return;
    setBusy(true);
    try {
      const res = await fetch('/api/license/activate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: newToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'لایسنس نامعتبر است.');
      setLicense(data.license);
      onLicenseChanged?.(data.license);
      setNewToken('');
      onToast('ok', 'لایسنس با موفقیت روی این دستگاه فعال شد.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'خطا در فعال‌سازی لایسنس');
    } finally {
      setBusy(false);
    }
  };

  if (!license) return null;

  return (
    <section className="panel license-settings-card" aria-label="وضعیت لایسنس و امنیت">
      <div className="places-key-head">
        <div className="rate-limit-icon">
          <Sparkles size={20} />
        </div>
        <div>
          <h3>لایسنس تجاری و قفل سخت‌افزاری (HWID)</h3>
          <p>{license.reason}</p>
        </div>
        <span className={`status-pill ${license.valid ? 'completed' : 'failed'}`}>
          {planLabels[license.plan] || license.plan} · {license.valid ? 'فعال' : 'غیرفعال'}
        </span>
      </div>

      <div className="license-meta-grid">
        <div>
          <small>کد سخت‌افزاری کوتاه</small>
          <strong dir="ltr">{license.hwidCode}</strong>
        </div>
        <div>
          <small>دارنده / شناسه</small>
          <strong>{license.customer || '—'} (<bdi dir="ltr">{license.licenseId || '—'}</bdi>)</strong>
        </div>
        <div>
          <small>اعتبار باقیمانده</small>
          <strong>
            {license.expiresAt === null
              ? 'دائمی (Lifetime)'
              : license.daysRemaining !== null && license.daysRemaining === 0
                ? 'کمتر از ۱ روز (امروز)'
                : license.daysRemaining !== null && license.daysRemaining > 0
                  ? `${license.daysRemaining.toLocaleString('fa-IR')} روز`
                  : 'منقضی‌شده'}
          </strong>
        </div>
        <div>
          <small>حالت حفاظتی بسته</small>
          <strong>{license.enforced ? 'قفل تجاری سخت‌افزاری فعال' : 'حالت توسعه محلی'}</strong>
        </div>
      </div>

      <div className="hwid-copy-strip">
        <span dir="ltr">{fullHwid}</span>
        <button
          type="button"
          className="ghost-button"
          onClick={() => {
            if (!fullHwid) return;
            void navigator.clipboard.writeText(fullHwid).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            });
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'کپی شد' : 'کپی HWID کامل'}
        </button>
      </div>

      <form className="license-activate-form" onSubmit={activate}>
        <input
          type="text"
          dir="ltr"
          value={newToken}
          onChange={(e) => setNewToken(e.target.value)}
          placeholder="ثبت یا ارتقای کلید لایسنس جدید (LR1....)"
          aria-label="کلید لایسنس جدید"
        />
        <button type="submit" className="primary-button" disabled={busy || !newToken.trim()}>
          {busy ? <LoaderCircle size={16} className="spin" /> : <KeyRound size={16} />} ثبت لایسنس
        </button>
      </form>
    </section>
  );
}
