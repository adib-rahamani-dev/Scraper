import express from 'express';
import { describe, expect, it } from 'vitest';
import { mountAdminOpsRoutes } from '../src/admin/ops-routes.js';
import type { CustomerLicenseRecord } from '../src/admin/vercel-admin.js';

describe('admin billing ops & support ops (Items 29 & 30)', () => {
  it('computes trial conversion funnel, reseller tracking, CSV export, bundle analysis, and breakage dashboard', async () => {
    const mockLicenses: CustomerLicenseRecord[] = [
      { lid: 'LIC-1', lidHash: 'a', customer: 'آرش', phone: '09000019001', note: '', plan: 'trial', hwidCode: 'LRHW-1', hwidHash: 'a'.repeat(64), issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), status: 'active', token: 't1' },
      { lid: 'LIC-2', lidHash: 'b', customer: 'آرش', phone: '09000019001', note: '', plan: 'pro', hwidCode: 'LRHW-1', hwidHash: 'a'.repeat(64), issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 300 * 86_400_000).toISOString(), status: 'active', token: 't2' },
    ];
    const app = express();
    app.use(express.json());
    mountAdminOpsRoutes(app, {
      requireAdmin: (_req, _res, next) => next(),
      readLicenses: async () => mockLicenses,
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const funnel = await (await fetch(`${base}/api/admin/ops/funnel`)).json() as {
        trialConversion: { trialsTotal: number; convertedToPaid: number; conversionPct: number };
        expiringWithin7Days: number;
      };
      expect(funnel.trialConversion.trialsTotal).toBe(1);
      expect(funnel.trialConversion.convertedToPaid).toBe(1);
      expect(funnel.trialConversion.conversionPct).toBe(100);
      expect(funnel.expiringWithin7Days).toBe(1);

      await fetch(`${base}/api/admin/ops/resellers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 'AGENT1', name: 'همکار تهران', commissionPercent: 15 }) });
      const resellers = await (await fetch(`${base}/api/admin/ops/resellers`)).json() as { payoutAutomationEnabled: boolean; resellers: Array<{ code: string }> };
      expect(resellers.payoutAutomationEnabled).toBe(false);
      expect(resellers.resellers[0]?.code).toBe('AGENT1');

      const csv = await (await fetch(`${base}/api/admin/ops/customers/export.csv`)).text();
      expect(csv).toContain('LIC-1');

      const analyzed = await (await fetch(`${base}/api/admin/support/analyze-bundle`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          redacted: true,
          systemHealth: { server: { version: '4.0.0' }, extension: { connected: false } },
          diagnostics: { sourceHealth: { brokenSources: [{ source: 'divar' }] } },
        }),
      })).json() as { snapshot: { brokenSources: string[] } };
      expect(analyzed.snapshot.brokenSources).toEqual(['divar']);

      const brk = await (await fetch(`${base}/api/admin/support/breakage-summary`)).json() as { bySource: Record<string, number> };
      expect(brk.bySource.divar).toBe(1);
    } finally {
      server.close();
    }
  });
});
