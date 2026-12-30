import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';
import type { Lead } from '../src/shared/types.js';
import { buildDailyTopDigest, classifyPhoneKind, scoreLeadWithExplanation } from '../src/shared/lead-scoring.js';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-scoring-'));
process.env.DATABASE_PATH = join(tempDir, 'scoring.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function makeLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: 1,
    projectId: 1,
    source: 'google-maps',
    title: 'کلینیک دندانپزشکی پارس',
    phone: '09000001001',
    phoneMasked: '0900***1001',
    city: 'تهران',
    category: 'دندانپزشکی',
    url: 'https://www.google.com/maps/place/test',
    score: 50,
    status: 'new',
    isBusiness: true,
    discoveredAt: new Date().toISOString(),
    address: 'تهران، ولیعصر',
    website: 'https://example.com',
    rating: '4.7',
    openingHours: '9-20',
    ...overrides,
  };
}

describe('lead scoring & daily top-20 digest (Item 9)', () => {
  it('classifies mobile vs landline phones accurately', () => {
    expect(classifyPhoneKind('09123456789')).toBe('mobile');
    expect(classifyPhoneKind('02188990011')).toBe('landline');
    expect(classifyPhoneKind('')).toBe('none');
  });

  it('scores hot business leads higher with Persian explanation and penalizes duplicate risk', () => {
    const hot = scoreLeadWithExplanation(makeLead(), {
      wantedCity: 'تهران',
      wantedCategory: 'دندانپزشکی',
      keywords: ['کلینیک'],
    });
    expect(hot.tier).toBe('hot');
    expect(hot.score).toBeGreaterThanOrEqual(85);
    expect(hot.summaryFa).toContain('چرا این سرنخ خوبه؟');

    const dupPenalized = scoreLeadWithExplanation(makeLead({ id: 2 }), {
      wantedCity: 'تهران',
      wantedCategory: 'دندانپزشکی',
      keywords: ['کلینیک'],
      duplicateRiskIds: new Set([2]),
    });
    expect(dupPenalized.score).toBeLessThan(hot.score);
  });

  it('builds daily top-20 digest excluding demo and excluded leads', () => {
    const list: Lead[] = [
      makeLead({ id: 1, title: 'عالی' }),
      makeLead({ id: 2, title: 'ضعیف', source: 'niyazban', isBusiness: false, phone: '', address: '', website: '', rating: '', openingHours: '' }),
      makeLead({ id: 3, title: 'دمو', isDemo: true }),
      makeLead({ id: 4, title: 'حذف‌شده', status: 'excluded' }),
    ];
    const digest = buildDailyTopDigest(list, { limit: 20 });
    expect(digest.map((d) => d.lead.id)).toEqual([1, 2]);
  });

  it('serves digest, score-detail, and recompute HTTP endpoints', async () => {
    const { createProject, createRun, insertLead } = await import('../src/server/db.js');
    const { installLeadScoringRoutes } = await import('../src/server/scoring-routes.js');
    const project = createProject({ name: 'تست امتیاز', targetUrl: 'https://iran-tejarat.com', source: 'iran-tejarat', city: 'تهران', keywords: ['کلینیک'], maxPages: 5, delayMs: 15000 });
    const run = createRun(project.id);
    insertLead({ projectId: project.id, runId: run.id, source: 'google-maps', title: 'کلینیک تست', phone: '09000001999', city: 'تهران', category: 'دندانپزشکی', url: 'https://example.com/1', score: 20, isBusiness: true });

    const app = express();
    app.use(express.json());
    installLeadScoringRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const dRes = await fetch(`${base}/api/leads/scoring/digest?limit=20`);
      expect(dRes.status).toBe(200);
      const digest = (await dRes.json()) as { items: Array<{ score: number; summaryFa: string }> };
      expect(digest.items.length).toBe(1);
      expect(digest.items[0]?.summaryFa).toContain('چرا این سرنخ خوبه؟');

      const rRes = await fetch(`${base}/api/leads/scoring/recompute`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ wantedCity: 'تهران' }),
      });
      expect(rRes.status).toBe(200);
      const recomputed = (await rRes.json()) as { updated: number };
      expect(recomputed.updated).toBe(1);
    } finally {
      server.close();
    }
  });
});
