import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-team-'));
process.env.DATABASE_PATH = join(tempDir, 'team.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('team mode, RBAC, round-robin, and duplicate-outreach guard (Item 17)', () => {
  it('enforces roles, distributes leads round-robin, blocks duplicate claims across operators, and reports stats', async () => {
    const { db, createProject, createRun, insertLead } = await import('../src/server/db.js');
    const { hasTeamPermission, installTeamRoutes } = await import('../src/server/team-routes.js');

    expect(hasTeamPermission('viewer', 'outreach_claim')).toBe(false);
    expect(hasTeamPermission('operator', 'outreach_claim')).toBe(true);
    expect(hasTeamPermission('operator', 'delete_data')).toBe(false);
    expect(hasTeamPermission('admin', 'manage_members')).toBe(true);

    const p = createProject({ name: 'تیم تست', targetUrl: 'https://iran-tejarat.com', source: 'iran-tejarat', city: 'تهران', keywords: [], maxPages: 5, delayMs: 15000 });
    const r = createRun(p.id);
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'شرکت یک', phone: '09000010001', city: 'تهران', category: 'خدمات', url: 'https://a.test', score: 80, isBusiness: true });
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'شرکت دو', phone: '09000010002', city: 'تهران', category: 'خدمات', url: 'https://b.test', score: 85, isBusiness: true });
    const leadIds = (db.prepare('SELECT id FROM leads ORDER BY id').all() as Array<{ id: number }>).map((x) => Number(x.id));

    const app = express();
    app.use(express.json());
    installTeamRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const m1 = await (await fetch(`${base}/api/team/members`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'سارا', role: 'operator' }) })).json() as { id: number };
      const m2 = await (await fetch(`${base}/api/team/members`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'علی', role: 'operator' }) })).json() as { id: number };
      const v1 = await (await fetch(`${base}/api/team/members`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'مدیربیننده', role: 'viewer' }) })).json() as { id: number };

      // Round-robin splits 2 leads across 2 operators
      const rr = await (await fetch(`${base}/api/team/assign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ leadIds, mode: 'round-robin' }) })).json() as { assigned: Array<{ memberId: number }> };
      expect(rr.assigned).toHaveLength(2);
      expect(new Set(rr.assigned.map((a) => a.memberId)).size).toBe(2);

      // Viewer cannot claim outreach
      const viewerRes = await fetch(`${base}/api/team/outreach-claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ leadId: leadIds[0], memberId: v1.id }) });
      expect(viewerRes.status).toBe(400);

      // Operator 1 claims lead 0 -> OK
      const claim1 = await fetch(`${base}/api/team/outreach-claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ leadId: leadIds[0], memberId: m1.id }) });
      expect(claim1.status).toBe(200);

      // Operator 2 tries same lead -> 409 duplicate-outreach prevention!
      const claim2 = await fetch(`${base}/api/team/outreach-claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ leadId: leadIds[0], memberId: m2.id }) });
      expect(claim2.status).toBe(409);
      const conflict = (await claim2.json()) as { messageFa: string };
      expect(conflict.messageFa).toContain('سارا');

      const overview = await (await fetch(`${base}/api/team/overview`)).json() as { cloudSyncEnabled: boolean };
      expect(overview.cloudSyncEnabled).toBe(false);

      const stats = await (await fetch(`${base}/api/team/stats`)).json() as { stats: Array<{ name: string; assigned_count: number }> };
      expect(stats.stats.find((s) => s.name === 'سارا')?.assigned_count).toBe(1);
    } finally {
      server.close();
    }
  });
});
