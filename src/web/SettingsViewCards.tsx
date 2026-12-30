import { useCallback, useEffect, useState } from 'react';
import { Command, Copy, ExternalLink, Globe2, KeyRound, MapPin, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { apiFetch as api } from './api-client';
import { useSmartPoll } from './useSmartPoll';
import { safeHttpUrl } from './url-safety';

export function AgentApiCard({ onToast }: { onToast: (kind: 'ok' | 'error', text: string) => void }) {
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

export function GooglePlacesKeyCard({ onSaved }: { onSaved: (msg: string) => void }) {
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
