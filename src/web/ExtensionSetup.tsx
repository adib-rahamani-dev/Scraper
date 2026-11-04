import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, LoaderCircle, Puzzle, RefreshCw, X } from 'lucide-react';
import { browserCommand } from './browser-bridge';
import { extensionMatchesPanel } from '../shared/browser-mode';

// The installer's final, user-selected step opens this page after Chrome installation.
export default function ExtensionSetup() {
  const requested = new URLSearchParams(location.search).get('setup') === 'connect';
  const [visible, setVisible] = useState(requested);
  const [state, setState] = useState<'busy' | 'done' | 'error'>('busy');
  const [message, setMessage] = useState('در حال شناسایی و اتصال افزونه به همین پنل…');
  const started = useRef(false);
  const connect = async () => {
    setState('busy');setMessage('در حال شناسایی و اتصال افزونه به همین پنل…');
    try {
      const installed = await browserCommand<{ connected: boolean; endpoint?: string }>('status');
      if (!extensionMatchesPanel(installed, location.origin)) {
        const response = await fetch('/api/extension-token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
        const result = await response.json();
        if (!response.ok || !result.token) throw new Error(result.error || 'ساخت اتصال ممکن نشد.');
        await browserCommand('configure', { token: result.token });
        const connected = await browserCommand<{ connected: boolean; endpoint?: string }>('status');
        if (!extensionMatchesPanel(connected, location.origin)) throw new Error('اتصال تأیید نشد؛ دوباره تلاش کن.');
      }
      setState('done');setMessage('افزونه متصل شد. آماده‌ای! از این به بعد فقط میان‌بر رادار را باز کن.');
      const url = new URL(location.href);url.searchParams.delete('setup');history.replaceState(null, '', url);
    } catch (error) {
      setState('error');setMessage(error instanceof Error ? error.message : 'افزونه هنوز شناسایی نشده است.');
    }
  };
  useEffect(() => { if (requested && !started.current) { started.current = true;void connect(); } }, [requested]);
  if (!visible) return null;
  return <section className={`extension-setup-banner ${state}`} aria-label="تکمیل نصب افزونه" role="status">
    {state === 'busy' ? <LoaderCircle size={23} className="spin"/> : state === 'done' ? <CheckCircle2 size={23}/> : <Puzzle size={23}/>}
    <div><strong>{state === 'done' ? 'راه‌اندازی کامل شد' : 'اتصال خودکار افزونه'}</strong><p>{message}</p>{state === 'error' && <small>در Chrome، Developer mode را روشن کن، Load unpacked را بزن و پوشهٔ افزونه را انتخاب کن؛ بعد «تازه‌سازی و اتصال» را بزن.</small>}</div>
    {state === 'error' && <button className="ghost-button" onClick={() => location.reload()}><RefreshCw size={16}/> تازه‌سازی و اتصال</button>}
    {state !== 'busy' && <button className="icon-btn" aria-label="بستن راهنمای اتصال" onClick={() => setVisible(false)}><X size={17}/></button>}
  </section>;
}
