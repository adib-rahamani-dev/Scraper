import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-ws-'));
process.env.DATABASE_PATH = join(tempDir, 'ws.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('multi-branch workspaces & shared blacklist (Item 22)', () => {
  it('detects cross-workspace duplicates, enforces shared blacklist, and generates per-branch reports', async () => {
    const { db, createProject, createRun, insertLead } = await import('../src/server/db.js');
    const { addToBlacklist, ensureOutreachSchema } = await import('../src/server/outreach-db.js');
    const { installWorkspaceRoutes } = await import('../src/server/workspaces-routes.js');
    ensureOutreachSchema();

    const p = createProject({ name: 'شعب', targetUrl: 'https://iran-tejarat.com', source: 'iran-tejarat', city: 'تهران', keywords: [], maxPages: 5, delayMs: 15000 });
    const r = createRun(p.id);
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'کلینیک شعبه', phone: '09000014001', city: 'تهران', category: 'کلینیک', url: 'https://a.test', score: 85, isBusiness: true });
    const leadId = Number((db.prepare('SELECT id FROM leads LIMIT 1').get() as { id: number }).id);
    addToBlacklist('09000014001', 'لغو مشترک', 'manual');

    const app = express();
    app.use(express.json());
    installWorkspaceRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const ws1 = await (await fetch(`${base}/api/workspaces`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'شعبه تهران', branchCode: 'tehran', city: 'تهران' }) })).json() as { id: number };
      const ws2 = await (await fetch(`${base}/api/workspaces`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'شعبه شیراز', branchCode: 'shiraz', city: 'شیراز' }) })).json() as { id: number };

      const a1 = await (await fetch(`${base}/api/workspaces/${ws1.id}/leads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ leadId }) })).json() as { sharedBlacklistHit: boolean };
      expect(a1.sharedBlacklistHit).toBe(true);

      const a2 = await (await fetch(`${base}/api/workspaces/${ws2.id}/leads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ leadId }) })).json() as { crossWorkspaceWarning: string; sharedBlacklistHit: boolean };
      expect(a2.sharedBlacklistHit).toBe(true);
      expect(a2.crossWorkspaceWarning).toContain('شعبه تهران');

      const rep = await (await fetch(`${base}/api/workspaces/${ws1.id}/report`)).json() as { totalLeads: number; blacklistedOverlap: number; sharedBlacklistEnforced: boolean };
      expect(rep.sharedBlacklistEnforced).toBe(true);
      expect(rep.totalLeads).toBe(1);
      expect(rep.blacklistedOverlap).toBe(1);
    } finally {
      server.close();
    }
  });
});
