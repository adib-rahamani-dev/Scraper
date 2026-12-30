import type express from 'express';
import { APP_VERSION } from '../shared/app-version.js';
import { createPaymentCheckoutStub, type PaymentGatewayProvider } from '../shared/payment-stub.js';
import {
  DEFAULT_SALES_CONFIG,
  PLAN_CATALOG,
  PLAN_ORDER,
  TRIAL_DAY_OPTIONS,
  TRIAL_EXPORT_MAX_ROWS,
  buildPersianPurchaseMessage,
  buildSalesChannelLink,
  normalizePlanId,
  resolvePlanEntitlements,
  type PlanId,
  type SalesChannelConfig,
} from '../shared/plans.js';
import { db } from './db.js';
import { evaluateCurrentLicense, type LicenseStatusSnapshot } from './license-guard.js';

const SALES_CONFIG_KEY = 'sales_channel_config';

export function getSalesChannelConfig(): SalesChannelConfig {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SALES_CONFIG_KEY) as
    | { value: string }
    | undefined;
  if (row?.value) {
    try {
      const parsed = JSON.parse(row.value) as Partial<SalesChannelConfig>;
      return {
        brandName: String(parsed.brandName || DEFAULT_SALES_CONFIG.brandName).trim(),
        telegramUrl: String(parsed.telegramUrl || '').trim(),
        whatsappUrl: String(parsed.whatsappUrl || '').trim(),
        phone: String(parsed.phone || '').trim(),
        supportNote: String(parsed.supportNote || DEFAULT_SALES_CONFIG.supportNote).trim(),
      };
    } catch { /* ignore */ }
  }
  return { ...DEFAULT_SALES_CONFIG };
}

export function saveSalesChannelConfig(patch: Partial<SalesChannelConfig>): SalesChannelConfig {
  const current = getSalesChannelConfig();
  const next: SalesChannelConfig = {
    brandName: String(patch.brandName ?? current.brandName).trim().slice(0, 120) || DEFAULT_SALES_CONFIG.brandName,
    telegramUrl: String(patch.telegramUrl ?? current.telegramUrl).trim().slice(0, 300),
    whatsappUrl: String(patch.whatsappUrl ?? current.whatsappUrl).trim().slice(0, 300),
    phone: String(patch.phone ?? current.phone).trim().slice(0, 40),
    supportNote: String(patch.supportNote ?? current.supportNote).trim().slice(0, 400),
  };
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(SALES_CONFIG_KEY, JSON.stringify(next));
  return next;
}

export type ExportLimitDecision =
  | { allowed: true; sliceTo: number | null; isTrialSample: boolean }
  | { allowed: false; status: 402; code: 'TRIAL_EXPORT_LIMIT'; maxRows: number; totalRows: number; error: string };

export function evaluatePlanExportLimit(
  totalRows: number,
  query: Record<string, unknown>,
  snapshotOverride?: LicenseStatusSnapshot,
): ExportLimitDecision {
  const snapshot = snapshotOverride ?? evaluateCurrentLicense().snapshot;
  const entitlements = snapshot.entitlements ?? resolvePlanEntitlements(snapshot.plan, snapshot.features);
  const maxRows = entitlements.exportMaxRows;
  if (maxRows === null || !Number.isFinite(maxRows)) {
    return { allowed: true, sliceTo: null, isTrialSample: false };
  }
  if (totalRows <= maxRows) {
    return { allowed: true, sliceTo: null, isTrialSample: false };
  }
  const sampleRequested = query.trialSample === '1' || query.trialSample === 'true';
  if (sampleRequested) {
    return { allowed: true, sliceTo: maxRows, isTrialSample: true };
  }
  return {
    allowed: false,
    status: 402,
    code: 'TRIAL_EXPORT_LIMIT',
    maxRows,
    totalRows,
    error: `در نسخه آزمایشی خروجی کامل تا ${maxRows.toLocaleString('fa-IR')} ردیف فعال است (درخواست فعلی: ${totalRows.toLocaleString('fa-IR')} ردیف). می‌توانید نمونه ${maxRows.toLocaleString('fa-IR')} ردیفی را دانلود کنید یا برای خروجی نامحدود ارتقا دهید.`,
  };
}

export function installBillingRoutes(app: express.Express): void {
  app.get('/api/billing/plans', (_req, res) => {
    const license = evaluateCurrentLicense().snapshot;
    const entitlements = license.entitlements ?? resolvePlanEntitlements(license.plan, license.features);
    const salesConfig = getSalesChannelConfig();
    res.json({
      plans: PLAN_ORDER.map((id) => PLAN_CATALOG[id]),
      trialDayOptions: [...TRIAL_DAY_OPTIONS],
      trialExportMaxRows: TRIAL_EXPORT_MAX_ROWS,
      currentPlan: entitlements.plan,
      entitlements,
      salesConfig,
      license,
    });
  });

  app.post('/api/billing/checkout-stub', (req, res) => {
    const rawPlan = String(req.body?.plan ?? 'basic');
    const normalized = normalizePlanId(rawPlan);
    const plan: PlanId = normalized === 'dev' ? 'basic' : normalized;
    const snapshot = evaluateCurrentLicense().snapshot;
    const result = createPaymentCheckoutStub({
      plan,
      customerName: String(req.body?.customerName ?? snapshot.customer ?? '').trim(),
      hwidHash: snapshot.hwidHash,
      provider: (req.body?.provider ?? 'none') as PaymentGatewayProvider,
    });
    res.status(501).json(result);
  });

  app.post('/api/billing/purchase-request', (req, res) => {
    const snapshot = evaluateCurrentLicense().snapshot;
    const rawIntent = String(req.body?.intent ?? 'upgrade');
    const intent: 'trial' | 'upgrade' | 'renew' =
      rawIntent === 'trial' || rawIntent === 'renew' ? rawIntent : 'upgrade';
    const rawPlan = String(req.body?.plan ?? (intent === 'trial' ? 'trial' : 'basic'));
    const normalized = normalizePlanId(rawPlan);
    const plan: PlanId = normalized === 'dev' ? 'basic' : normalized;
    const trialDays: 7 | 14 = Number(req.body?.trialDays) === 14 ? 14 : 7;
    const customerName = String(req.body?.customerName ?? snapshot.customer ?? '').trim();

    const message = buildPersianPurchaseMessage({
      intent,
      plan,
      customerName,
      hwidHash: snapshot.hwidHash,
      hwidCode: snapshot.hwidCode,
      version: APP_VERSION,
      trialDays,
    });
    const salesConfig = getSalesChannelConfig();
    res.json({
      intent,
      plan,
      trialDays: intent === 'trial' ? trialDays : undefined,
      message,
      salesConfig,
      telegramLink: buildSalesChannelLink(salesConfig.telegramUrl, message),
      whatsappLink: buildSalesChannelLink(salesConfig.whatsappUrl, message),
      hwidCode: snapshot.hwidCode,
      hwidFull: snapshot.hwidHash ? `LRHW-${snapshot.hwidHash}` : '',
    });
  });
}
