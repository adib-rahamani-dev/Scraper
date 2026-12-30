import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type express from 'express';
import { APP_VERSION } from '../shared/app-version.js';
import { db, persistDatabase } from './db.js';
import { extensionTokenStatus, issueExtensionToken } from './cloud-capture.js';
import { getBridgeSnapshot } from './extension-bridge.js';
import { evaluateCurrentLicense } from './license-guard.js';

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

function detectChromeBinary(): { found: boolean; path: string } {
  if (process.platform === 'win32') {
    const candidates = [
      process.env.LEAD_RADAR_CHROME_PATH,
      process.env.PROGRAMFILES ? join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      process.env['PROGRAMFILES(X86)'] ? join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    ].filter(Boolean) as string[];
    for (const c of candidates) {
      if (existsSync(c)) return { found: true, path: c };
    }
    return { found: false, path: '' };
  }
  const unixCandidates = [
    process.env.LEAD_RADAR_CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean) as string[];
  for (const c of unixCandidates) {
    if (existsSync(c)) return { found: true, path: c };
  }
  try {
    const out = execFileSync('which', ['google-chrome'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (out) return { found: true, path: out };
  } catch { /* ignore */ }
  return { found: false, path: '' };
}

export function resolveExtensionDir(): string {
  if (process.env.LEAD_RADAR_EXTENSION_DIR) return resolve(process.env.LEAD_RADAR_EXTENSION_DIR);
  if (process.env.LOCALAPPDATA) {
    const winDir = join(process.env.LOCALAPPDATA, 'LeadRadar', 'extension');
    if (existsSync(join(winDir, 'manifest.json'))) return winDir;
  }
  return resolve('extension');
}

export async function collectSetupHealth(options?: {
  bridgeOverride?: ReturnType<typeof getBridgeSnapshot>;
  companionCheck?: () => Promise<boolean>;
}): Promise<SetupHealthReport> {
  const items: SetupHealthItem[] = [];

  // 1. Server
  items.push({
    id: 'server',
    labelFa: 'سرور محلی رادار',
    status: 'ok',
    detailFa: `سرویس محلی فعال است (نسخه ${APP_VERSION})`,
  });

  // 2. Database quick_check
  try {
    const row = db.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined;
    const ok = String(row?.quick_check ?? '') === 'ok';
    items.push({
      id: 'database',
      labelFa: 'پایگاه داده محلی SQLite',
      status: ok ? 'ok' : 'error',
      detailFa: ok ? 'سالم و آمادهٔ ذخیره سرنخ‌ها' : `خطا در بررسی پایگاه داده: ${row?.quick_check ?? 'نامشخص'}`,
      actionHintFa: ok ? undefined : 'از بخش «حریم خصوصی و اعتماد» تست پشتیبان را اجرا کنید.',
    });
  } catch {
    items.push({
      id: 'database',
      labelFa: 'پایگاه داده محلی SQLite',
      status: 'error',
      detailFa: 'دسترسی به پایگاه داده محلی ممکن نشد.',
      actionHintFa: 'برنامه را ببندید و دوباره اجرا کنید.',
    });
  }

  // 3. Chrome detection
  const chrome = detectChromeBinary();
  items.push({
    id: 'chrome',
    labelFa: 'مرورگر Google Chrome',
    status: chrome.found ? 'ok' : 'warn',
    detailFa: chrome.found ? 'مرورگر Chrome شناسایی شد' : 'Chrome در مسیرهای استاندارد پیدا نشد',
    actionHintFa: chrome.found ? undefined : 'برای استفاده از دیوار، شیپور و نقشه‌ها، Google Chrome را نصب کنید.',
  });

  // 4. Local extension files
  const extensionDir = resolveExtensionDir();
  const manifestPath = join(extensionDir, 'manifest.json');
  let extDiskVersion = '';
  let extDiskStatus: HealthItemStatus = 'error';
  let extDiskDetail = 'پوشه یا فایل manifest.json افزونه یافت نشد.';
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { version?: string; name?: string };
      extDiskVersion = String(manifest.version ?? '');
      if (extDiskVersion === APP_VERSION) {
        extDiskStatus = 'ok';
        extDiskDetail = `فایل‌های افزونه نسخه ${extDiskVersion} آماده است`;
      } else {
        extDiskStatus = 'warn';
        extDiskDetail = `نسخه فایل افزونه (${extDiskVersion || 'نامشخص'}) با برنامه (${APP_VERSION}) متفاوت است`;
      }
    } catch {
      extDiskDetail = 'فایل manifest.json افزونه خواندنی نیست.';
    }
  }
  items.push({
    id: 'extensionFiles',
    labelFa: 'فایل‌های افزونه محلی',
    status: extDiskStatus,
    detailFa: extDiskDetail,
    actionHintFa: extDiskStatus === 'ok' ? undefined : 'دکمه «تعمیر و جفت‌سازی خودکار» را بزنید یا برنامه را دوباره نصب کنید.',
  });

  // 5. Live extension bridge & version match
  const bridge = options?.bridgeOverride ?? getBridgeSnapshot();
  const tok = extensionTokenStatus();
  const versionMismatch = Boolean(bridge.connected && bridge.version && bridge.version !== APP_VERSION);
  const needsRepair = versionMismatch || (bridge.connected && !tok.active);
  if (bridge.connected && !versionMismatch && tok.active) {
    items.push({
      id: 'extensionBridge',
      labelFa: 'اتصال زنده افزونه Chrome',
      status: 'ok',
      detailFa: `افزونه متصل و همگام است (نسخه ${bridge.version || APP_VERSION})`,
    });
  } else if (versionMismatch) {
    items.push({
      id: 'extensionBridge',
      labelFa: 'اتصال زنده افزونه Chrome',
      status: 'error',
      detailFa: `نسخه قدیمی یا ناهماهنگ متصل است: ${bridge.version} (انتظار: ${APP_VERSION})`,
      actionHintFa: 'در chrome://extensions روی دکمه Reload افزونه بزنید یا از «تعمیر خودکار» استفاده کنید.',
    });
  } else if (bridge.connected && !tok.active) {
    items.push({
      id: 'extensionBridge',
      labelFa: 'اتصال زنده افزونه Chrome',
      status: 'warn',
      detailFa: 'افزونه دیده شد اما کلید جفت‌سازی فعال نیست.',
      actionHintFa: 'روی «تعمیر و جفت‌سازی خودکار» کلیک کنید.',
    });
  } else {
    items.push({
      id: 'extensionBridge',
      labelFa: 'اتصال زنده افزونه Chrome',
      status: 'warn',
      detailFa: 'افزونه هنوز متصل نشده است.',
      actionHintFa: 'مراحل ۳ گانه نصب افزونه در Chrome را انجام دهید.',
    });
  }

  // 6. Companion service (4311)
  let companionOnline = false;
  if (options?.companionCheck) {
    companionOnline = await options.companionCheck();
  } else {
    const port = Number(process.env.COMPANION_PORT ?? 4311);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/state`, { signal: AbortSignal.timeout(1200) });
      companionOnline = r.ok;
    } catch {
      companionOnline = false;
    }
  }
  items.push({
    id: 'companion',
    labelFa: 'سرویس همراه پیام‌رسان‌ها (Companion)',
    status: companionOnline ? 'ok' : 'warn',
    detailFa: companionOnline ? 'سرویس همراه آماده ارسال ایمن پیام است' : 'سرویس همراه فعلاً خاموش است (فقط برای ارسال پیام لازم است)',
    actionHintFa: companionOnline ? undefined : 'هنگام استفاده از استودیو پیام‌رسانی، سرویس همراه را اجرا کنید.',
  });

  // 7. License
  const lic = evaluateCurrentLicense().snapshot;
  items.push({
    id: 'license',
    labelFa: 'وضعیت لایسنس',
    status: lic.valid ? (lic.daysRemaining !== null && lic.daysRemaining <= 5 ? 'warn' : 'ok') : 'error',
    detailFa: lic.valid
      ? `${lic.entitlements?.labelFa || lic.plan}${lic.daysRemaining !== null ? ` · ${lic.daysRemaining.toLocaleString('fa-IR')} روز باقی‌مانده` : ''}`
      : lic.reason || 'لایسنس فعال نیست.',
    actionHintFa: lic.valid ? undefined : 'لایسنس معتبر یا تست ۷ روزه را فعال کنید.',
  });

  const hasError = items.some((i) => i.status === 'error');
  const hasWarn = items.some((i) => i.status === 'warn');
  const overall: HealthItemStatus = hasError ? 'error' : hasWarn ? 'warn' : 'ok';

  return {
    overall,
    expectedExtensionVersion: APP_VERSION,
    extensionDir,
    chromeDetected: chrome.found,
    chromePath: chrome.path,
    versionMismatch,
    needsRepair,
    items,
    checkedAt: new Date().toISOString(),
  };
}

export function installSetupHealthRoutes(
  app: express.Express,
  options?: { isAuthenticated?: (req: express.Request) => boolean; authConfigured?: boolean },
): void {
  app.get('/api/setup/health', async (_req, res) => {
    try {
      res.json(await collectSetupHealth());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'بررسی سلامت سیستم ممکن نشد.' });
    }
  });

  app.post('/api/setup/repair-extension', async (req, res) => {
    if (options?.authConfigured && options.isAuthenticated && !options.isAuthenticated(req)) {
      return res.status(401).json({ error: 'برای تعمیر کلید اتصال افزونه ابتدا وارد پنل شوید.', requiresAuth: true });
    }
    try {
      const extensionDir = resolveExtensionDir();
      const manifestPath = join(extensionDir, 'manifest.json');
      if (!existsSync(manifestPath)) {
        return res.status(404).json({ error: 'فایل manifest.json افزونه در مسیر محلی یافت نشد.' });
      }
      const issued = issueExtensionToken();
      await persistDatabase();
      res.json({
        ok: true,
        token: issued.token,
        expiresAt: issued.expiresAt,
        expectedVersion: APP_VERSION,
        extensionDir,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعمیر اتصال افزونه انجام نشد.' });
    }
  });
}
