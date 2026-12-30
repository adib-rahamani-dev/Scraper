import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, LoaderCircle, Puzzle, RefreshCw, Wrench, X } from 'lucide-react';
import { browserCommand } from './browser-bridge';
import { extensionMatchesPanel } from '../shared/browser-mode';
import { APP_VERSION } from '../shared/app-version';

// The installer's final, user-selected step opens this page after Chrome installation.
export default function ExtensionSetup({ onOpenGuided }: { onOpenGuided?: () => void } = {}) {
  const setupParam = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('setup') : null;
  const requested = setupParam === 'connect' || setupParam === 'guided';
  const [visible, setVisible] = useState(requested);
  const [state, setState] = useState<'busy' | 'done' | 'error'>('busy');
  const [message, setMessage] = useState('در حال شناسایی و اتصال افزونه به همین پنل…');
  const [versionWarning, setVersionWarning] = useState('');
  const started = useRef(false);
  const aliveRef = useRef(true);
  useEffect(() => () => { aliveRef.current = false; }, []);

  const connect = async () => {
    setState('busy');
    setVersionWarning('');
    setMessage('در حال شناسایی و اتصال افزونه به همین پنل…');
    try {
      const installed = await browserCommand<{ connected: boolean; endpoint?: string; version?: string }>('status');
      if (installed.version && installed.version !== APP_VERSION) {
        setVersionWarning(`نسخه افزونه نصب‌شده (${installed.version}) قدیمی‌تر از نسخه برنامه (${APP_VERSION}) است. در chrome://extensions دکمه Reload را بزنید.`);
      }
      if (!extensionMatchesPanel(installed, window.location.origin)) {
        const response = await fetch('/api/setup/repair-extension', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.token) throw new Error(result.error || 'ساخت اتصال ممکن نشد.');
        await browserCommand('configure', { token: result.token });
        const connected = await browserCommand<{ connected: boolean; endpoint?: string }>('status');
        if (!extensionMatchesPanel(connected, window.location.origin)) throw new Error('اتصال تأیید نشد؛ دوباره تلاش کن.');
      }
      if (!aliveRef.current) return;
      setState('done');
      setMessage('افزونه متصل و همگام شد. آماده‌ای! از این به بعد فقط میان‌بر رادار را باز کن.');
      const url = new URL(window.location.href);
      url.searchParams.delete('setup');
      window.history.replaceState(null, '', url);
    } catch (error) {
      if (!aliveRef.current) return;
      setState('error');
      setMessage(error instanceof Error ? error.message : 'افزونه هنوز شناسایی نشده است.');
    }
  };

  useEffect(() => {
    if (requested && !started.current) {
      started.current = true;
      void connect();
    }
  }, [requested]);

  if (!visible) return null;
  const isDesktop = typeof window !== 'undefined' && window.__LEAD_RADAR_DESKTOP__ === true;
  return (
    <section className={`extension-setup-banner ${state}`} aria-label="تکمیل نصب افزونه" role="status">
      {state === 'busy' ? <LoaderCircle size={23} className="spin" /> : state === 'done' ? <CheckCircle2 size={23} /> : <Puzzle size={23} />}
      <div>
        <strong>{state === 'done' ? 'راه‌اندازی کامل شد' : 'اتصال و تعمیر خودکار افزونه'}</strong>
        <p>{message}</p>
        {versionWarning && <small style={{ color: '#fbbf24', display: 'block' }}>{versionWarning}</small>}
        {state === 'error' && (
          <small>
            {isDesktop
              ? 'افزونه باید در مرورگر Chrome اصلی نصب و فعال باشد تا به نسخهٔ دسکتاپ متصل شود.'
              : 'در Chrome، Developer mode را روشن کن، Load unpacked را بزن و پوشهٔ افزونه را انتخاب کن؛ بعد «تعمیر و تلاش مجدد» را بزن.'}
          </small>
        )}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {onOpenGuided && (
          <button type="button" className="ghost-button" onClick={onOpenGuided}>
            <Wrench size={15} /> راهنمای تصویری
          </button>
        )}
        {state === 'error' && (
          <button type="button" className="ghost-button" onClick={() => void connect()}>
            <RefreshCw size={16} /> تلاش مجدد اتصال
          </button>
        )}
      </div>
      {state !== 'busy' && (
        <button type="button" className="icon-btn" aria-label="بستن راهنمای اتصال" onClick={() => setVisible(false)}>
          <X size={17} />
        </button>
      )}
    </section>
  );
}
