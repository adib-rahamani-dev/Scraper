import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-target-'));
process.env.DATABASE_PATH = join(tempDir, 'target.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('search & targeting power (Item 14)', () => {
  it('provides 10 Iranian business niche presets and accurate geo radius math', async () => {
    const { IRAN_NICHE_PRESETS, haversineKm } = await import('../src/server/targeting-routes.js');
    expect(IRAN_NICHE_PRESETS.length).toBeGreaterThanOrEqual(10);
    // Azadi Square -> Milad Tower (~4 km)
    const km = haversineKm(35.6997, 51.3380, 35.7448, 51.3753);
    expect(km).toBeGreaterThan(4);
    expect(km).toBeLessThan(8);
  });

  it('matches exclusions by phone or business keyword', async () => {
    const { isExcludedByList } = await import('../src/server/targeting-routes.js');
    const list = [
      { pattern: '09000009999', kind: 'customer' },
      { pattern: 'رقیب تست', kind: 'competitor' },
    ];
    expect(isExcludedByList({ title: 'شرکت الف', phone: '09000009999' }, list).excluded).toBe(true);
    expect(isExcludedByList({ title: 'فروشگاه رقیب تست تهران', phone: '09000001111' }, list).excluded).toBe(true);
    expect(isExcludedByList({ title: 'مشتری تازه', phone: '09000001111' }, list).excluded).toBe(false);
  });

  it('clamps saved search interval >= 6h and flags new-lead alerts excluding exclusion list', async () => {
    const { createProject, createRun, insertLead } = await import('../src/server/db.js');
    const { installTargetingRoutes } = await import('../src/server/targeting-routes.js');

    const p = createProject({ name: 'تست تارگت', targetUrl: 'https://iran-tejarat.com', source: 'iran-tejarat', city: 'تهران', keywords: [], maxPages: 5, delayMs: 15000 });
    const r = createRun(p.id);
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'کلینیک دندانپزشکی مهر', phone: '09000006001', city: 'تهران', category: 'کلینیک', url: 'https://a.test', score: 85, isBusiness: true });
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'کلینیک رقیب', phone: '09000006002', city: 'تهران', category: 'کلینیک', url: 'https://b.test', score: 85, isBusiness: true });

    const app = express();
    app.use(express.json());
    installTargetingRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      await fetch(`${base}/api/targeting/exclusions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pattern: 'کلینیک رقیب', kind: 'competitor' }),
      });
      const ssRes = await fetch(`${base}/api/targeting/saved-searches`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'کلینیک تهران', city: 'تهران', keywords: 'کلینیک', intervalHours: 1 }),
      });
      const ss = (await ssRes.json()) as { id: number; intervalHours: number };
      expect(ss.intervalHours).toBe(6);

      const chkRes = await fetch(`${base}/api/targeting/saved-searches/${ss.id}/check`, { method: 'POST' });
      const chk = (await chkRes.json()) as { matchedCount: number; newLeadsAlert: number };
      expect(chk.matchedCount).toBe(1);
      expect(chk.newLeadsAlert).toBe(1);
    } finally {
      server.close();
    }
  });
});
