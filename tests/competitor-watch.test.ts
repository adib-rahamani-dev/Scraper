import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-comp-'));
process.env.DATABASE_PATH = join(tempDir, 'comp.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('competitor & market watch (Item 18)', () => {
  it('tracks selected public competitors, fires price/offer change alerts, detects new entrants, and emits weekly brief', async () => {
    const { createProject, createRun, insertLead } = await import('../src/server/db.js');
    const { installCompetitorWatchRoutes } = await import('../src/server/competitor-watch.js');

    const p = createProject({ name: 'رصد', targetUrl: 'https://iran-tejarat.com', source: 'iran-tejarat', city: 'تهران', keywords: [], maxPages: 5, delayMs: 15000 });
    const r = createRun(p.id);
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'رقیب جدید بازار', phone: '09000011001', city: 'تهران', category: 'کلینیک', url: 'https://example.org/new-clinic', score: 85, isBusiness: true });

    const app = express();
    app.use(express.json());
    installCompetitorWatchRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const addRes = await fetch(`${base}/api/competitors/watchlist`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'کلینیک رقیب ۱',
          source: 'google-maps',
          url: 'https://example.com/clinic-1',
          city: 'تهران',
          category: 'کلینیک',
          price: '۱۲ میلیون',
          offerSummary: 'تخفیف افتتاحیه',
        }),
      });
      expect(addRes.status).toBe(201);
      const { id } = (await addRes.json()) as { id: number };

      const snapRes = await fetch(`${base}/api/competitors/watchlist/${id}/snapshot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ price: '۱۰ میلیون', offerSummary: 'مشاوره رایگان' }),
      });
      const snap = (await snapRes.json()) as { alertsCreated: string[] };
      expect(snap.alertsCreated).toEqual(['price_change', 'offer_change']);

      const newRes = await (await fetch(`${base}/api/competitors/detect-new?city=تهران&category=کلینیک`)).json() as { count: number };
      expect(newRes.count).toBe(1);

      const brief = await (await fetch(`${base}/api/competitors/weekly-brief`)).json() as { priceChanges: number; offerChanges: number; highlightsFa: string[] };
      expect(brief.priceChanges).toBe(1);
      expect(brief.offerChanges).toBe(1);
      expect(brief.highlightsFa.length).toBeGreaterThan(0);
    } finally {
      server.close();
    }
  });
});
