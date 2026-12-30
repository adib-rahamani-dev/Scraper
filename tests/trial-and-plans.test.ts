import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it, vi } from 'vitest';

const isolatedDir = vi.hoisted(() => {
  const { mkdtempSync: mkd } = require('node:fs');
  const { tmpdir: td } = require('node:os');
  const { join: jn } = require('node:path');
  const dir = mkd(jn(td(), 'lr-trial-plans-'));
  process.env.DATABASE_PATH = jn(dir, 'test.db');
  return dir;
});

import {
  PLAN_CATALOG,
  TRIAL_EXPORT_MAX_ROWS,
  buildPersianPurchaseMessage,
  buildSalesChannelLink,
  normalizePlanId,
  resolvePlanEntitlements,
} from '../src/shared/plans.js';
import { createPaymentCheckoutStub } from '../src/shared/payment-stub.js';
import { generateLicenseKeyPair, hashHwidFactors, issueLicenseToken, verifyClockAnchor, signClockAnchor } from '../src/shared/license.js';
import { activateLicenseToken, evaluateCurrentLicense } from '../src/server/license-guard.js';
import { evaluatePlanExportLimit, installBillingRoutes, saveSalesChannelConfig } from '../src/server/plan-guard.js';
import { db } from '../src/server/db.js';

describe('Part 0.3 trial licenses, plans, feature flags, and payment stub', () => {
  afterAll(() => {
    try { db.close(); } catch { /* ignore */ }
    rmSync(isolatedDir, { recursive: true, force: true });
  });

  it('maps legacy plan IDs and resolves Trial/Basic/Pro/Team entitlements accurately', () => {
    expect(normalizePlanId('standard')).toBe('basic');
    expect(normalizePlanId('enterprise')).toBe('team');
    expect(normalizePlanId('basic')).toBe('basic');
    expect(normalizePlanId('team')).toBe('team');
    expect(normalizePlanId('trial')).toBe('trial');

    const trial = resolvePlanEntitlements('trial');
    expect(trial.isTrial).toBe(true);
    expect(trial.exportMaxRows).toBe(TRIAL_EXPORT_MAX_ROWS);
    expect(trial.features).toContain('scraper');
    expect(trial.features).not.toContain('ai_assist');

    const basic = resolvePlanEntitlements('standard');
    expect(basic.plan).toBe('basic');
    expect(basic.exportMaxRows).toBeNull();
    expect(basic.features).toContain('scoring');

    const team = resolvePlanEntitlements('enterprise');
    expect(team.plan).toBe('team');
    expect(team.features).toContain('team_roles');

    expect(PLAN_CATALOG.basic.priceDisplay).toBe('استعلام قیمت / گفتگو با فروش');
  });

  it('builds prefilled Persian purchase/trial requests and documented payment stub', () => {
    const msg = buildPersianPurchaseMessage({
      intent: 'trial',
      plan: 'trial',
      trialDays: 14,
      customerName: 'فروشگاه بهار',
      hwidHash: 'a'.repeat(64),
      hwidCode: 'LR-AAAA-AAAA-AAAA-AAAA-AAAA',
      version: '4.0.0',
    });
    expect(msg).toContain('۱۴ روزه'.replace('۱۴', '14'));
    expect(msg).toContain('فروشگاه بهار');
    expect(msg).toContain(`LRHW-${'a'.repeat(64)}`);

    const tg = buildSalesChannelLink('https://t.me/lead_radar_sales', msg);
    expect(tg).toContain('https://t.me/lead_radar_sales?text=');
    const wa = buildSalesChannelLink('https://wa.me/989120000000', msg);
    expect(wa).toContain('wa.me/989120000000');

    const stub = createPaymentCheckoutStub({ plan: 'pro', customerName: 'Test', hwidHash: 'a'.repeat(64) });
    expect(stub.ok).toBe(false);
    expect(stub.stub).toBe(true);
    expect(stub.code).toBe('PAYMENT_GATEWAY_NOT_CONFIGURED');
  });

  it('supports 7-day and 14-day Trial tokens and enforces 25-row Trial export limit', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'lr-trial-lic-'));
    const prevDir = process.env.LEAD_RADAR_LICENSE_DIR;
    process.env.LEAD_RADAR_LICENSE_DIR = tempDir;

    try {
      const { publicKey, privateKey, cmk } = generateLicenseKeyPair();
      const trust = { format: 'lead-radar-license-trust-v1' as const, licensePublicKey: publicKey };
      const { hwidHash } = evaluateCurrentLicense({ trustOverride: trust, enforceOverride: true }).snapshot;

      const trial7 = issueLicenseToken({ lid: 'TRIAL-7', customer: 'مشتری تست', plan: 'trial', hwidHash, days: 7, cmk, privateKeyPem: privateKey });
      const snap7 = activateLicenseToken(trial7, { trustOverride: trust, enforceOverride: true });
      expect(snap7.valid).toBe(true);
      expect(snap7.normalizedPlan).toBe('trial');
      expect(snap7.daysRemaining).toBe(7);

      const blocked = evaluatePlanExportLimit(80, {}, snap7);
      expect(blocked.allowed).toBe(false);
      if (!blocked.allowed) {
        expect(blocked.status).toBe(402);
        expect(blocked.code).toBe('TRIAL_EXPORT_LIMIT');
        expect(blocked.maxRows).toBe(25);
      }

      const sample = evaluatePlanExportLimit(80, { trialSample: '1' }, snap7);
      expect(sample).toEqual({ allowed: true, sliceTo: 25, isTrialSample: true });

      const trial14 = issueLicenseToken({ lid: 'TRIAL-14', customer: 'مشتری تست', plan: 'trial', hwidHash, days: 14, cmk, privateKeyPem: privateKey });
      const snap14 = activateLicenseToken(trial14, { trustOverride: trust, enforceOverride: true });
      expect(snap14.daysRemaining).toBe(14);

      // Clock anchor timingSafeEqual check
      const now = Date.now();
      const anchor = signClockAnchor(now, hashHwidFactors({ machineGuid: 'g1' }).hwidHash);
      expect(verifyClockAnchor(anchor, hashHwidFactors({ machineGuid: 'g1' }).hwidHash)).toBe(now);
      expect(verifyClockAnchor(`${now}.badhex`, hashHwidFactors({ machineGuid: 'g1' }).hwidHash)).toBeNull();
    } finally {
      if (prevDir === undefined) delete process.env.LEAD_RADAR_LICENSE_DIR;
      else process.env.LEAD_RADAR_LICENSE_DIR = prevDir;
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('serves billing plans, purchase-request, and checkout-stub endpoints', async () => {
    saveSalesChannelConfig({ telegramUrl: 'https://t.me/test_sales', whatsappUrl: 'https://wa.me/989121234567', phone: '09121234567' });

    const app = express();
    app.use(express.json());
    installBillingRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((r) => server.once('listening', r));
    const { port } = server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;

    try {
      const plansRes = await fetch(`${base}/api/billing/plans`);
      expect(plansRes.status).toBe(200);
      const plansJson = (await plansRes.json()) as { plans: unknown[]; salesConfig: { telegramUrl: string } };
      expect(plansJson.plans).toHaveLength(4);
      expect(plansJson.salesConfig.telegramUrl).toBe('https://t.me/test_sales');

      const reqRes = await fetch(`${base}/api/billing/purchase-request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ intent: 'upgrade', plan: 'pro', customerName: 'کلینیک نور' }),
      });
      expect(reqRes.status).toBe(200);
      const reqJson = (await reqRes.json()) as { telegramLink: string; whatsappLink: string; message: string };
      expect(reqJson.message).toContain('کلینیک نور');
      expect(reqJson.telegramLink).toContain('t.me/test_sales');
      expect(reqJson.whatsappLink).toContain('wa.me/989121234567');

      const stubRes = await fetch(`${base}/api/billing/checkout-stub`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ plan: 'basic' }),
      });
      expect(stubRes.status).toBe(501);
      expect(((await stubRes.json()) as { code: string }).code).toBe('PAYMENT_GATEWAY_NOT_CONFIGURED');
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
