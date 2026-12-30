import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-analytics-'));
process.env.DATABASE_PATH = join(tempDir, 'analytics.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('campaign funnel & ROI analytics (Item 13)', () => {
  it('computes real funnel, CPL/RPL/ROI, best revenue source, and generates XLSX + printable HTML', async () => {
    const { db, createProject, createRun, insertLead } = await import('../src/server/db.js');
    const { ensureCrmSchema } = await import('../src/server/crm-routes.js');
    const { buildCampaignFunnelReport, buildWeeklyReportWorkbook, renderPrintableWeeklyReportHtml } = await import('../src/server/campaign-analytics.js');
    ensureCrmSchema(db);

    const p = createProject({ name: 'تست تحلیل', targetUrl: 'https://iran-tejarat.com', source: 'iran-tejarat', city: 'تهران', keywords: [], maxPages: 5, delayMs: 15000 });
    const r = createRun(p.id);
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'کافه الف', phone: '09000005001', city: 'تهران', category: 'کافه', url: 'https://a.test', score: 90, isBusiness: true });
    insertLead({ projectId: p.id, runId: r.id, source: 'divar', title: 'فروشگاه ب', phone: '09000005002', city: 'شیراز', category: 'فروشگاه', url: 'https://b.test', score: 65, isBusiness: true });

    const gId = Number((db.prepare("SELECT id FROM leads WHERE source = 'google-maps'").get() as { id: number }).id);
    db.prepare("UPDATE leads SET pipeline_stage = 'won', deal_value = 10000000, cost_value = 1000000 WHERE id = ?").run(gId);

    const report = buildCampaignFunnelReport(db);
    expect(report.totals.collected).toBe(2);
    expect(report.totals.won).toBe(1);
    expect(report.totals.totalRevenue).toBe(10_000_000);
    expect(report.bestRevenueSource).toBe('google-maps');
    const gm = report.bySource.find((s) => s.key === 'google-maps')!;
    expect(gm.roiPercent).toBe(900);

    const xlsx = await buildWeeklyReportWorkbook(report);
    expect(xlsx.length).toBeGreaterThan(2000);

    const html = renderPrintableWeeklyReportHtml(report);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('google-maps');
  });
});
