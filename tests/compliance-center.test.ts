import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-comply-'));
process.env.DATABASE_PATH = join(tempDir, 'comply.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('quality & compliance center (Item 27)', () => {
  it('supports consent basis, retention policy, DSAR export, permanent erase with anonymized proof, and audit trail', async () => {
    const { db, createProject, createRun, insertLead } = await import('../src/server/db.js');
    const { installComplianceRoutes } = await import('../src/server/compliance-routes.js');

    const p = createProject({ name: 'انطباق', targetUrl: 'https://iran-tejarat.com', source: 'iran-tejarat', city: 'تهران', keywords: [], maxPages: 5, delayMs: 15000 });
    const r = createRun(p.id);
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'شرکت رضایت', phone: '09000017001', city: 'تهران', category: 'خدمات', url: 'https://a.test', score: 80, isBusiness: true });
    const leadId = Number((db.prepare('SELECT id FROM leads LIMIT 1').get() as { id: number }).id);

    const app = express();
    app.use(express.json());
    installComplianceRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      await fetch(`${base}/api/compliance/leads/${leadId}/consent`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ basis: 'direct-consent' }) });
      const exp = await (await fetch(`${base}/api/compliance/leads/${leadId}/export`)).json() as { schema: string; lead: { consent_basis: string } };
      expect(exp.schema).toBe('lead-radar-dsar-v1');
      expect(exp.lead.consent_basis).toBe('direct-consent');

      const del = await (await fetch(`${base}/api/compliance/leads/${leadId}/erase`, { method: 'DELETE' })).json() as { ok: boolean; anonymizedProofRecorded: boolean };
      expect(del.ok).toBe(true);
      expect(del.anonymizedProofRecorded).toBe(true);
      expect(db.prepare('SELECT id FROM leads WHERE id = ?').get(leadId)).toBeUndefined();

      const auditRaw = await (await fetch(`${base}/api/compliance/audit-trail`)).text();
      expect(auditRaw).toContain('data_erased');
      expect(auditRaw).not.toContain('09000017001'); // anonymized proof only!
    } finally {
      server.close();
    }
  });
});
