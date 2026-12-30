import { useRef, useState } from 'react';
import { RefreshCw, DownloadCloud, CheckCircle2 } from 'lucide-react';
import { APP_VERSION } from '../shared/app-version';
import { apiFetch } from './api-client';
import { browserCommand } from './browser-bridge';
import { useSmartPoll } from './useSmartPoll';

type AutoUpdateInfo = {
  installedVersion: string;
  latestVersion: string;
  available: boolean;
  changelog: string;
  repository: string;
  lastCheckedAt: string | null;
  checking: boolean;
  applying: boolean;
  canDirectUpdate: boolean;
  error: string;
  releaseUrl: string;
};

export default function DesktopUpdateControl() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [autoInfo, setAutoInfo] = useState<AutoUpdateInfo | null>(null);
  const userMessageRef = useRef(false);

  useSmartPoll(async (signal) => {
    let serverApplying = false;
    try {
      const info = await apiFetch<AutoUpdateInfo>('/api/updates/status', { signal });
      setAutoInfo(info);
      serverApplying = Boolean(info.applying);
    } catch { /* ignore */ }
    try {
      const state = await browserCommand<{ desktopUpdatePending?: unknown; desktopUpdateError?: string; state?: { status: string; message: string } }>('update-status');
      setUpdating(serverApplying || Boolean(state.desktopUpdatePending));
      if (state.desktopUpdateError) {
        setFailed(true);
        setMessage(state.desktopUpdateError);
      } else if (state.state?.status === 'completed' && !userMessageRef.current) {
        setFailed(false);
        setMessage(state.state.message);
      }
    } catch {
      setUpdating(serverApplying);
    }
  }, 6000, true, true);

  async function checkGithubNow() {
    setBusy(true);
    setFailed(false);
    userMessageRef.current = true;
    try {
      const info = await apiFetch<AutoUpdateInfo>('/api/updates/check', { method: 'POST', body: '{}' });
      setAutoInfo(info);
      if (info.error) {
        setFailed(true);
        setMessage(info.error);
      } else if (info.available) {
        setMessage(`نسخهٔ جدید ${info.latestVersion} روی گیت‌هاب منتشر شده است!`);
      } else {
        setMessage('برنامه در آخرین نسخهٔ منتشرشده قرار دارد.');
      }
    } catch (err) {
      setFailed(true);
      setMessage(err instanceof Error ? err.message : 'بررسی مخزن گیت‌هاب ممکن نشد.');
    } finally {
      setBusy(false);
    }
  }

  async function update() {
    setBusy(true);
    userMessageRef.current = true;
    setMessage('بررسی نسخهٔ امضاشده…');
    setFailed(false);
    try {
      let result: { applying?: boolean } | null = null;
      try {
        const next = await browserCommand<{ available: boolean; version: string }>('update-check');
        if (!next.available) {
          setMessage('برنامه و افزونه در آخرین نسخهٔ منتشرشده هستند.');
          return;
        }
        setMessage(`دریافت و اعتبارسنجی نسخهٔ ${next.version}؛ پنل و برگه‌های رادار پس از نصب تازه می‌شوند…`);
        result = await browserCommand<{ applying?: boolean }>('update-apply', { version: next.version, confirmed: true });
      } catch (bridgeErr) {
        const bridgeMsg = bridgeErr instanceof Error ? bridgeErr.message : '';
        const hostMissing = /متصل نیست|پاسخ نداد|میزبان|not found|disconnected|unsupported/i.test(bridgeMsg);
        if (!autoInfo?.canDirectUpdate || !hostMissing) throw bridgeErr;
        const checkData = await apiFetch<AutoUpdateInfo>('/api/updates/check', { method: 'POST', body: '{}' });
        if (!checkData.available) {
          setMessage('برنامه در آخرین نسخهٔ منتشرشده قرار دارد.');
          return;
        }
        result = await apiFetch<{ applying?: boolean }>('/api/updates/apply', {
          method: 'POST',
          body: JSON.stringify({ version: checkData.latestVersion }),
        });
      }
      setUpdating(result?.applying === true);
      setMessage(
        result?.applying
          ? 'بسته تأیید شد؛ اپ راه‌اندازی مجدد و افزونه خودکار بارگذاری می‌شود. این برگه را باز نگه دار.'
          : 'آخرین نسخه نصب است.',
      );
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? error.message : 'بررسی آپدیت ممکن نشد.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel desktop-update-control" aria-label="به‌روزرسانی یکپارچه">
      <div className="update-control-top">
        <div>
          <strong>اتوآپدیت هوشمند از GitHub Releases</strong>
          <small>
            نسخهٔ فعلی: <bdi dir="ltr">{autoInfo?.installedVersion || APP_VERSION}</bdi>
            {autoInfo?.available ? <> · نسخهٔ جدید: <bdi dir="ltr">{autoInfo.latestVersion}</bdi></> : ' · همگام با آخرین نسخه'}
          </small>
        </div>
        <div className="page-actions">
          <button type="button" className="ghost-button" disabled={busy || updating} onClick={() => void checkGithubNow()}>
            <CheckCircle2 size={15} /> بررسی گیت‌هاب
          </button>
          <button type="button" className="primary-button" disabled={busy || updating} onClick={() => void update()}>
            {busy || updating ? <RefreshCw size={16} className="spin" /> : <DownloadCloud size={16} />}
            {busy || updating ? 'در حال آپدیت…' : 'آپدیت اپ و افزونه'}
          </button>
        </div>
      </div>
      <small>فقط بستهٔ امضاشده و رمزنگاری‌شده · نیازمند پایان صف‌ها · اطلاعات، لایسنس و پروفایل‌های شما در زمان نصب و بازگشت حفظ می‌شوند.</small>
      {autoInfo?.available && (
        <div className="update-changelog" role="region" aria-label="تغییرات نسخه جدید" style={{ marginTop: '10px', padding: '10px 12px', borderRadius: '10px', border: '1px solid rgba(99,102,241,0.3)', background: 'rgba(99,102,241,0.06)' }}>
          <strong style={{ display: 'block', marginBottom: '4px' }}>تغییرات نسخهٔ {autoInfo.latestVersion} (پیش از نصب):</strong>
          <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>
            {autoInfo.changelog || 'بهبود پایداری، امنیت و سازگاری منابع. برای مشاهدهٔ جزئیات کامل به صفحهٔ انتشار مراجعه کنید.'}
          </div>
        </div>
      )}
      {message && (
        <p className={failed ? 'login-error' : ''} role={failed ? 'alert' : 'status'}>
          {message}
        </p>
      )}
    </section>
  );
}
