import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';
import { APP_VERSION } from '../shared/app-version.js';
import { db } from './db.js';
import { getAgentApiEnabled } from './agent-api.js';
import { getCloudRelayConfig } from './cloud-relay.js';
import { runLiveBackupRestoreProof, verifySqliteBackupBuffer } from './local-backup.js';

export function buildPrivacyManifest() {
  const dbPath = resolve(process.env.DATABASE_PATH ?? 'data/lead-radar.sqlite');
  let dbBytes = 0;
  try {
    if (existsSync(dbPath)) dbBytes = statSync(dbPath).size;
  } catch { /* ignore */ }

  const agentApiEnabled = getAgentApiEnabled();
  const relayCfg = getCloudRelayConfig();
  const cloudRelayEnabled = Boolean(relayCfg.enabled && relayCfg.privacyConsentAccepted);

  return {
    version: APP_VERSION,
    localOnlyByDefault: true,
    dataOwnership: '۱۰۰٪ سرنخ‌ها، یادداشت‌ها، قالب‌ها و فایل‌های خروجی متعلق به شماست و روی رایانه شما ذخیره می‌شود.',
    storage: [
      {
        item: 'بانک سرنخ‌ها، کمپین‌ها و تنظیمات',
        location: 'پایگاه داده محلی SQLite روی همین دستگاه',
        bytes: dbBytes,
        leavesPc: false,
      },
      {
        item: 'کلید لایسنس و لنگر زمان ضدتقلب',
        location: 'پوشه داده محلی LeadRadar (license.lic / .lr-clock-anchor)',
        bytes: null,
        leavesPc: false,
      },
      {
        item: 'نشست‌های پیام‌رسان‌ها و افزونه کروم',
        location: 'پروفایل محلی مرورگر در رایانه شما',
        bytes: null,
        leavesPc: false,
      },
    ],
    outboundConnections: [
      {
        name: 'بررسی به‌روزرسانی‌های امضاشده',
        purpose: 'دریافت مانیفست امضاشدهٔ آپدیت (بدون ارسال سرنخ یا شماره)',
        alwaysActive: true,
        sendsLeadData: false,
      },
      {
        name: 'بررسی فهرست ابطال لایسنس (Revocation)',
        purpose: 'استعلام فقط شناسهٔ هش‌شدهٔ لایسنس (بدون دادهٔ مشتری)',
        alwaysActive: true,
        sendsLeadData: false,
      },
      {
        name: 'API محلی (/api/v1/*)',
        purpose: 'اتصال ابزارهای اتوماسیون فقط با کلید Bearer (پیش‌فرض خاموش)',
        alwaysActive: false,
        currentlyEnabled: agentApiEnabled,
        sendsLeadData: agentApiEnabled,
      },
      {
        name: 'همگام‌سازی ابری اختیاری (Cloud Relay)',
        purpose: 'ارسال تا ۸۰۰ سرنخ به سرور ابری انتخاب‌شده با رضایت صریح کاربر (پیش‌فرض خاموش)',
        alwaysActive: false,
        currentlyEnabled: cloudRelayEnabled,
        sendsLeadData: cloudRelayEnabled,
      },
    ],
    licenseSummary: [
      'نرم‌افزار تجاری اختصاصی متصل به سخت‌افزار (HWID).',
      'مالکیت ۱۰۰٪ داده‌ها متعلق به خریدار است.',
      'محدودیت نرخ (حداقل ۳۰ ثانیه، حداکثر ۲۰ درخواست در ساعت) و لیست سیاه لغو اشتراک برای ایمنی حساب شما قفل شده است.',
    ],
    runtimeFlags: {
      agentApiEnabled,
      cloudRelayEnabled,
    },
    generatedAt: new Date().toISOString(),
  };
}

export function installTrustRoutes(app: express.Express): void {
  app.get('/api/trust/privacy-manifest', (_req, res) => {
    try {
      res.json(buildPrivacyManifest());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'دریافت اطلاعات حریم خصوصی ممکن نشد.' });
    }
  });

  app.post('/api/trust/backup-proof', async (_req, res) => {
    try {
      const proof = await runLiveBackupRestoreProof(db);
      res.json(proof);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'اجرای تست سلامت پشتیبان ممکن نشد.' });
    }
  });

  app.post('/api/trust/verify-backup-file', express.json({ limit: '20mb' }), async (req, res) => {
    try {
      const b64 = String(req.body?.base64 ?? '').trim();
      if (!b64) return res.status(400).json({ error: 'محتوای فایل پشتیبان ارسال نشده است.' });
      const clean = b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64;
      const bytes = Buffer.from(clean, 'base64');
      const report = await verifySqliteBackupBuffer(bytes);
      res.json(report);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فایل پشتیبان نامعتبر یا آسیب‌دیده است.' });
    }
  });
}
