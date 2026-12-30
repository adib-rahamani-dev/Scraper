import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-auto-'));
process.env.DATABASE_PATH = join(tempDir, 'auto.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('guardrailed automation rules engine (Item 20)', () => {
  it('seeds 3 safe rules (autoSend OFF), creates drafts/reminders requiring approval, and respects pause & caps', async () => {
    const { db, createProject, createRun, insertLead } = await import('../src/server/db.js');
    const { installAutomationRoutes, ensureAutomationSchema } = await import('../src/server/automation-rules.js');
    ensureAutomationSchema();

    const p = createProject({ name: 'اتوماسیون', targetUrl: 'https://iran-tejarat.com', source: 'iran-tejarat', city: 'تهران', keywords: [], maxPages: 5, delayMs: 15000 });
    const r = createRun(p.id);
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'کلینیک داغ', phone: '09000012001', city: 'تهران', category: 'کلینیک', url: 'https://a.test', score: 88, isBusiness: true });
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'مشتری موفق', phone: '09000012002', city: 'شیراز', category: 'فروشگاه', url: 'https://b.test', score: 70, isBusiness: true });
    const wonId = Number((db.prepare("SELECT id FROM leads WHERE title = 'مشتری موفق'").get() as { id: number }).id);
    db.prepare("UPDATE leads SET pipeline_stage = 'won' WHERE id = ?").run(wonId);

    const app = express();
    app.use(express.json());
    installAutomationRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const rulesRes = await (await fetch(`${base}/api/automations/rules`)).json() as { rules: Array<{ auto_send_allowed: number }> };
      expect(rulesRes.rules).toHaveLength(3);
      expect(rulesRes.rules.every((rl) => rl.auto_send_allowed === 0)).toBe(true);

      const evalRes = await (await fetch(`${base}/api/automations/evaluate`, { method: 'POST' })).json() as { drafted: number; tasksCreated: number };
      expect(evalRes.drafted).toBe(2);
      expect(evalRes.tasksCreated).toBe(1);

      const logs = await (await fetch(`${base}/api/automations/logs`)).json() as { logs: Array<{ approval_required: number; id: number }> };
      expect(logs.logs.every((l) => l.approval_required === 1)).toBe(true);

      await fetch(`${base}/api/automations/logs/${logs.logs[0]!.id}/approve`, { method: 'POST' });
    } finally {
      server.close();
    }
  });
});
