import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-crm-'));
process.env.DATABASE_PATH = join(tempDir, 'crm.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('mini-CRM pipeline, reminders, tags, saved views, and timeline (Item 11)', () => {
  it('supports 7 pipeline stages, deal values, overdue/today queue, tags, saved views, and timeline events', async () => {
    const { db, createProject, createRun, insertLead } = await import('../src/server/db.js');
    const { installCrmRoutes } = await import('../src/server/crm-routes.js');

    const p = createProject({ name: 'تست CRM', targetUrl: 'https://iran-tejarat.com', source: 'iran-tejarat', city: 'تهران', keywords: [], maxPages: 5, delayMs: 15000 });
    const r = createRun(p.id);
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'کلینیک آرامش', phone: '09000003001', city: 'تهران', category: 'کلینیک', url: 'https://a.test', score: 82, isBusiness: true });
    const leadId = Number((db.prepare('SELECT id FROM leads LIMIT 1').get() as { id: number }).id);

    const app = express();
    app.use(express.json());
    installCrmRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      // Stage transitions + deal value
      const stRes = await fetch(`${base}/api/crm/leads/${leadId}/stage`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ stage: 'negotiating', dealValue: 15_000_000, costValue: 500_000, note: 'پیشنهاد قیمت ارسال شد' }),
      });
      expect(stRes.status).toBe(200);

      // Tags
      await fetch(`${base}/api/crm/leads/${leadId}/tags`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tag: 'مشتری ویژه' }),
      });

      // Overdue reminder
      const pastIso = new Date(Date.now() - 2 * 3_600_000).toISOString();
      const remRes = await fetch(`${base}/api/crm/leads/${leadId}/reminders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'پیگیری تلفنی قرارداد', dueAt: pastIso }),
      });
      expect(remRes.status).toBe(201);

      const qRes = await fetch(`${base}/api/crm/reminders/today`);
      const queue = (await qRes.json()) as { overdueCount: number };
      expect(queue.overdueCount).toBe(1);

      // Saved view
      const vRes = await fetch(`${base}/api/crm/views`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'داغ‌های تهران', filters: { city: 'تهران', minScore: 75 } }),
      });
      expect(vRes.status).toBe(201);

      // Pipeline check
      const pipeRes = await fetch(`${base}/api/crm/pipeline`);
      const pipe = (await pipeRes.json()) as { stages: { negotiating: { count: number; totalDealValue: number } } };
      expect(pipe.stages.negotiating.count).toBe(1);
      expect(pipe.stages.negotiating.totalDealValue).toBe(15_000_000);

      // Timeline check
      const tlRes = await fetch(`${base}/api/crm/leads/${leadId}/timeline`);
      const tl = (await tlRes.json()) as { tags: string[]; timeline: Array<{ kind: string }> };
      expect(tl.tags).toEqual(['مشتری ویژه']);
      expect(tl.timeline.some((e) => e.kind === 'stage_change')).toBe(true);
      expect(tl.timeline.some((e) => e.kind === 'note_added')).toBe(true);
      expect(tl.timeline.some((e) => e.kind === 'collected')).toBe(true);
    } finally {
      server.close();
    }
  });
});
