import { extensionMatchesPanel } from '../shared/browser-mode';

declare global {
  interface Window {
    __LEAD_RADAR_DESKTOP__?: boolean;
  }
}

export type DesktopBridgeStatus = {
  connected: boolean;
  transport: 'websocket' | 'none';
  version: string;
  capabilities: string[];
  connectedAt: string | null;
  lastHeartbeatAt: string | null;
  status: Record<string, unknown> | null;
};

let panelBridgeSeen = false;

async function postMessageCommand<T>(action: string, payload: Record<string, unknown>, timeout: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', receive);
      reject(new Error('BRIDGE_TIMEOUT'));
    }, timeout);
    function receive(event: MessageEvent) {
      if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'lead-radar-response' || event.data.id !== id) return;
      panelBridgeSeen = true;
      window.clearTimeout(timer);
      window.removeEventListener('message', receive);
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data.result as T);
    }
    window.addEventListener('message', receive);
    window.postMessage({ type: 'lead-radar-command', id, action, payload }, location.origin);
  });
}

async function serverBridgeCommand<T>(action: string, payload: Record<string, unknown>): Promise<T> {
  const response = await fetch('/api/bridge/command', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, payload }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'ارتباط با افزونهٔ Chrome برقرار نشد؛ مطمئن شو Chrome باز است.');
  }
  return data.result as T;
}

export async function getDesktopBridgeStatus(): Promise<DesktopBridgeStatus | null> {
  try {
    const response = await fetch('/api/bridge/status');
    if (!response.ok) return null;
    return (await response.json()) as DesktopBridgeStatus;
  } catch {
    return null;
  }
}

async function rawCommand<T>(action: string, payload: Record<string, unknown>): Promise<T> {
  const isDesktop = typeof window !== 'undefined' && window.__LEAD_RADAR_DESKTOP__ === true;
  if (isDesktop) {
    return await serverBridgeCommand<T>(action, payload);
  }
  const timeout =
    action === 'status' ? (panelBridgeSeen ? 1800 : 900) :
    action === 'update-apply' ? 360_000 :
    action === 'reveal-contact' ? 120_000 :
    action === 'capture-business' ? 60_000 :
    action === 'login-status' ? 45_000 :
    30_000;

  try {
    return await postMessageCommand<T>(action, payload, timeout);
  } catch (error) {
    if (error instanceof Error && error.message === 'BRIDGE_TIMEOUT') {
      const bridge = await getDesktopBridgeStatus();
      if (bridge?.connected) {
        return await serverBridgeCommand<T>(action, payload);
      }
      throw new Error('افزونهٔ Chrome متصل نیست. Chrome دارای افزونه را باز کن یا اتصال افزونه را بررسی کن.');
    }
    throw error;
  }
}

export async function browserCommand<T = unknown>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (action === 'search' && ['divar', 'sheypoor'].includes(String(payload.source)) && (String(payload.city || '').startsWith('city:') || Boolean(payload.district))) {
    const installed = await rawCommand<{ capabilities?: string[]; version?: string }>('status', {});
    if (!installed.capabilities?.includes('location-filters')) {
      throw new Error(`افزونهٔ ${installed.version || 'قدیمی'} فیلتر مکان جدید را ندارد؛ ابتدا اپ و افزونه را با هم آپدیت کن. جست‌وجوی کل ایران جایگزین نشده است.`);
    }
  }
  if (['login-status', 'reveal-contact', 'capture-business', 'focus-contact', 'clear-contact-alert'].includes(action)) {
    const installed = await rawCommand<{ capabilities?: string[]; version?: string; connected?: boolean; endpoint?: string }>('status', {});
    const capability = action === 'capture-business' ? 'business-capture' : action;
    if (!installed.capabilities?.includes(capability)) {
      throw new Error(`افزونهٔ نصب‌شده ${installed.version || 'قدیمی'} این فرمان را ندارد؛ آخرین بسته را از پنل نصب و Reload کن، سپس برگه‌های سایت و پنل را تازه کن.`);
    }
    if (['reveal-contact', 'capture-business'].includes(action) && !extensionMatchesPanel(installed, location.origin)) {
      throw new Error('افزونه باید به همین پنل لوکال متصل باشد؛ اتصال افزونه را تنظیم کن.');
    }
  }
  return await rawCommand<T>(action, payload);
}
