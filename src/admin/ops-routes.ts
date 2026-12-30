import type express from 'express';
import { safeCsvCell } from '../shared/security.js';
import { normalizePlanId } from '../shared/plans.js';
import type { CustomerLicenseRecord } from './vercel-admin.js';

export interface ResellerRecord {
  code: string;
  name: string;
  commissionPercent: number;
  referralsCount: number;
  notes: string;
  createdAt: string;
}

export interface CustomerOpsMeta {
  tags: string[];
  notes: string;
  featureOverrides: Record<string, boolean>;
}

export interface SubmittedBundleSummary {
  receivedAt: string;
  appVersion: string;
  brokenSources: string[];
  extensionConnected: boolean;
}

const memResellers: ResellerRecord[] = [];
const memMeta = new Map<string, CustomerOpsMeta>();
const memBundles: SubmittedBundleSummary[] = [];

export const REMOTE_HELP_CHECKLIST_FA = [
  'بررسی اتصال اینترنت سیستم و باز بودن سرور محلی روی پورت 4300',
  'باز کردن صفحه سلامت سیستم و دریافت بسته پشتیبانی بدون شماره تماس',
  'بررسی تطابق نسخهٔ افزونه کروم با نسخهٔ برنامه و زدن دکمه تعمیر اتصال',
  'بررسی معتبر بودن لایسنس و تاریخ ساعت خودکار ویندوز',
  'بررسی هشدار اختلال منابع (در صورت تغییر ظاهر سایت هدف)',
  'بررسی آزاد بودن حداقل ۲۰۰ مگابایت فضا روی دیسک و سالم بودن بکاپ SQLite',
];

export const CANNED_REPLIES_FA = [
  { id: 'ext_repair', title: 'راهنمای اتصال مجدد افزونه', body: 'سلام و احترام، لطفاً در پنل روی دکمه «سلامت سیستم» بزنید، سپس «تعمیر اتصال افزونه» را انتخاب کنید و صفحه chrome://extensions را یک بار تازه (Reload) نمایید.' },
  { id: 'source_broken', title: 'پاسخ اختلال موقت یک منبع', body: 'سپاس از ارسال گزارش عیب‌یابی. همکاران فنی الگوی استخراج این منبع را بررسی می‌کنند و پس از انتشار نسخه جدید، پیام به‌روزرسانی داخل پنل نمایش داده خواهد شد.' },
  { id: 'hwid_reset', title: 'تأیید انتقال سخت‌افزار (HWID)', body: 'درخواست انتقال لایسنس شما ثبت شد. لطفاً کد تیکت و شناسه HWID جدید را ارسال کنید تا کلید جدید صادر و لایسنس قبلی ابطال شود.' },
  { id: 'trial_upgrade', title: 'تبدیل دوره آزمایشی به اشتراک کامل', body: 'خوشحالیم که دوره آزمایشی برای شما مفید بوده است! تمام سرنخ‌ها و یادداشت‌های شما هنگام فعال‌سازی اشتراک Basic/Pro/Team کاملاً حفظ می‌شوند.' },
];

export function mountAdminOpsRoutes(
  app: express.Express,
  deps: {
    requireAdmin: express.RequestHandler;
    readLicenses: () => Promise<CustomerLicenseRecord[]>;
  },
): void {
  // --- Item 29: Billing-ready Ops ---
  app.get('/api/admin/ops/funnel', deps.requireAdmin, async (_req, res) => {
    const items = await deps.readLicenses();
    const byPlan: Record<string, number> = { trial: 0, basic: 0, pro: 0, team: 0 };
    const customerPlans = new Map<string, Set<string>>();
    const nowMs = Date.now();
    let expiring7d = 0;

    for (const item of items) {
      const p = normalizePlanId(item.plan);
      byPlan[p] = (byPlan[p] ?? 0) + 1;
      const key = (item.phone || item.customer || '').trim().toLowerCase();
      if (key) {
        const set = customerPlans.get(key) ?? new Set<string>();
        set.add(p);
        customerPlans.set(key, set);
      }
      if (item.status === 'active' && item.expiresAt) {
        const days = Math.ceil((Date.parse(item.expiresAt) - nowMs) / 86_400_000);
        if (days >= 0 && days <= 7) expiring7d++;
      }
    }

    let trialsTotal = 0;
    let trialsConverted = 0;
    for (const plans of customerPlans.values()) {
      if (plans.has('trial')) {
        trialsTotal++;
        if (plans.has('basic') || plans.has('pro') || plans.has('team')) trialsConverted++;
      }
    }

    res.json({
      totalLicenses: items.length,
      activeLicenses: items.filter((i) => i.status === 'active').length,
      revokedLicenses: items.filter((i) => i.status === 'revoked').length,
      byPlan,
      expiringWithin7Days: expiring7d,
      trialConversion: {
        trialsTotal,
        convertedToPaid: trialsConverted,
        conversionPct: trialsTotal > 0 ? Math.round((trialsConverted / trialsTotal) * 1000) / 10 : 0,
      },
    });
  });

  app.get('/api/admin/ops/customers/export.csv', deps.requireAdmin, async (_req, res) => {
    const items = await deps.readLicenses();
    const header = ['LID', 'Customer', 'Phone', 'Plan', 'Status', 'IssuedAt', 'ExpiresAt', 'Tags'];
    const rows = items.map((i) => {
      const meta = memMeta.get(i.lid);
      return [i.lid, i.customer, i.phone, i.plan, i.status, i.issuedAt, i.expiresAt ?? 'lifetime', (meta?.tags ?? []).join('|')];
    });
    const csv = `\uFEFF${[header, ...rows].map((r) => r.map(safeCsvCell).join(',')).join('\r\n')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="lead-radar-customers-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  });

  app.post('/api/admin/ops/customers/:lid/meta', deps.requireAdmin, (req, res) => {
    const lid = String(req.params.lid);
    const b = (req.body ?? {}) as { tags?: string[]; notes?: string; featureOverrides?: Record<string, boolean> };
    const prev = memMeta.get(lid) ?? { tags: [], notes: '', featureOverrides: {} };
    const next: CustomerOpsMeta = {
      tags: Array.isArray(b.tags) ? b.tags.map((t) => String(t).trim().slice(0, 32)).filter(Boolean).slice(0, 20) : prev.tags,
      notes: b.notes !== undefined ? String(b.notes).slice(0, 1000) : prev.notes,
      featureOverrides: b.featureOverrides && typeof b.featureOverrides === 'object' ? { ...prev.featureOverrides, ...b.featureOverrides } : prev.featureOverrides,
    };
    memMeta.set(lid, next);
    res.json({ ok: true, lid, meta: next });
  });

  app.get('/api/admin/ops/resellers', deps.requireAdmin, (_req, res) => {
    res.json({ payoutAutomationEnabled: false, resellers: memResellers });
  });

  app.post('/api/admin/ops/resellers', deps.requireAdmin, (req, res) => {
    const b = (req.body ?? {}) as Partial<ResellerRecord>;
    const code = String(b.code ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
    const name = String(b.name ?? '').trim().slice(0, 80);
    if (!code || !name) return res.status(400).json({ error: 'کد معرف و نام همکار فروش الزامی است.' });
    const record: ResellerRecord = {
      code,
      name,
      commissionPercent: Math.max(0, Math.min(50, Number(b.commissionPercent) || 0)),
      referralsCount: Math.max(0, Math.trunc(Number(b.referralsCount) || 0)),
      notes: String(b.notes ?? '').slice(0, 240),
      createdAt: new Date().toISOString(),
    };
    const idx = memResellers.findIndex((r) => r.code === code);
    if (idx >= 0) memResellers[idx] = record;
    else memResellers.unshift(record);
    res.status(201).json({ ok: true, reseller: record });
  });

  // --- Item 30: Support Ops ---
  app.get('/api/admin/support/checklist', deps.requireAdmin, (_req, res) => {
    res.json({ checklistFa: REMOTE_HELP_CHECKLIST_FA });
  });

  app.get('/api/admin/support/canned-replies', deps.requireAdmin, (_req, res) => {
    res.json({ replies: CANNED_REPLIES_FA });
  });

  app.post('/api/admin/support/analyze-bundle', deps.requireAdmin, (req, res) => {
    const bundle = (req.body ?? {}) as {
      redacted?: boolean;
      systemHealth?: { server?: { version?: string }; extension?: { connected?: boolean } };
      diagnostics?: { app?: { version?: string }; sourceHealth?: { brokenSources?: Array<{ source?: string }> } };
    };
    const appVersion = String(bundle.systemHealth?.server?.version ?? bundle.diagnostics?.app?.version ?? 'unknown');
    const brokenSources = (bundle.diagnostics?.sourceHealth?.brokenSources ?? [])
      .map((s) => String(s.source ?? ''))
      .filter(Boolean);
    const extensionConnected = Boolean(bundle.systemHealth?.extension?.connected);

    const summary: SubmittedBundleSummary = {
      receivedAt: new Date().toISOString(),
      appVersion,
      brokenSources,
      extensionConnected,
    };
    memBundles.unshift(summary);
    if (memBundles.length > 200) memBundles.length = 200;

    res.json({
      ok: true,
      redactedVerified: Boolean(bundle.redacted),
      snapshot: summary,
      recommendationsFa: [
        !extensionConnected ? 'اتصال افزونه کروم قطع است؛ راهنمای تعمیر اتصال را ارسال کنید.' : 'اتصال افزونه کروم برقرار است.',
        brokenSources.length ? `منابع مختل گزارش‌شده: ${brokenSources.join('، ')}` : 'منبع مختلی در این بسته گزارش نشده است.',
      ],
    });
  });

  app.get('/api/admin/support/breakage-summary', deps.requireAdmin, (_req, res) => {
    const bySource: Record<string, number> = {};
    const byVersion: Record<string, number> = {};
    for (const b of memBundles) {
      byVersion[b.appVersion] = (byVersion[b.appVersion] ?? 0) + 1;
      for (const s of b.brokenSources) bySource[s] = (bySource[s] ?? 0) + 1;
    }
    res.json({ submittedBundlesCount: memBundles.length, bySource, byVersion });
  });
}
