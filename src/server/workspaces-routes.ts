import type { Express } from 'express';
import { db } from './db.js';
import { ensureCrmSchema } from './crm-routes.js';
import { ensureOutreachSchema } from './outreach-db.js';

export function ensureWorkspaceSchema(): void {
  ensureCrmSchema(db);
  ensureOutreachSchema();
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      branch_code TEXT NOT NULL UNIQUE,
      city TEXT NOT NULL DEFAULT '',
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workspace_leads (
      workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      lead_id INTEGER NOT NULL,
      assigned_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, lead_id)
    );
  `);
  const count = Number((db.prepare('SELECT COUNT(*) AS n FROM workspaces').get() as { n: number }).n);
  if (count === 0) {
    db.prepare('INSERT INTO workspaces (name, branch_code, city, is_default, created_at) VALUES (?, ?, ?, 1, ?)').run(
      'شعبه اصلی',
      'main',
      '',
      new Date().toISOString(),
    );
  }
}

export function installWorkspaceRoutes(app: Express): void {
  ensureWorkspaceSchema();

  app.get('/api/workspaces', (_req, res) => {
    const items = db.prepare(`
      SELECT
        w.*,
        (SELECT COUNT(*) FROM workspace_leads wl WHERE wl.workspace_id = w.id) AS assigned_leads_count
      FROM workspaces w
      ORDER BY w.is_default DESC, w.id ASC
    `).all();
    const sharedBlacklistCount = Number((db.prepare('SELECT COUNT(*) AS n FROM opt_out_blacklist').get() as { n: number }).n);
    res.json({ workspaces: items, sharedBlacklistCount });
  });

  app.post('/api/workspaces', (req, res) => {
    const b = (req.body ?? {}) as { name?: string; branchCode?: string; city?: string };
    const name = String(b.name ?? '').trim().slice(0, 80);
    const branchCode = String(b.branchCode ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 40);
    if (name.length < 2 || branchCode.length < 2) {
      return res.status(400).json({ error: 'نام شعبه و کد انگلیسی معتبر (حداقل ۲ نویسه) الزامی است.' });
    }
    try {
      const info = db.prepare('INSERT INTO workspaces (name, branch_code, city, is_default, created_at) VALUES (?, ?, ?, 0, ?)').run(
        name,
        branchCode,
        String(b.city ?? '').trim().slice(0, 80),
        new Date().toISOString(),
      );
      res.status(201).json({ ok: true, id: Number(info.lastInsertRowid), name, branchCode });
    } catch {
      res.status(409).json({ error: 'این کد شعبه قبلاً ثبت شده است.' });
    }
  });

  app.delete('/api/workspaces/:id', (req, res) => {
    const id = Number(req.params.id);
    const ws = db.prepare('SELECT is_default FROM workspaces WHERE id = ?').get(id) as { is_default: number } | undefined;
    if (!ws) return res.status(404).json({ error: 'شعبه یافت نشد.' });
    if (ws.is_default) return res.status(400).json({ error: 'شعبه اصلی قابل حذف نیست.' });
    db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  app.post('/api/workspaces/:id/leads', (req, res) => {
    const wsId = Number(req.params.id);
    const leadId = Number((req.body as { leadId?: unknown })?.leadId);
    const ws = db.prepare('SELECT id, name FROM workspaces WHERE id = ?').get(wsId) as { id: number; name: string } | undefined;
    if (!ws) return res.status(404).json({ error: 'شعبه یافت نشد.' });
    const lead = db.prepare('SELECT id, phone FROM leads WHERE id = ?').get(leadId) as { id: number; phone: string } | undefined;
    if (!lead) return res.status(404).json({ error: 'سرنخ یافت نشد.' });

    // Cross-workspace dedup warning
    const otherBranches = db.prepare(`
      SELECT w.id, w.name
      FROM workspace_leads wl
      JOIN workspaces w ON w.id = wl.workspace_id
      JOIN leads l ON l.id = wl.lead_id
      WHERE wl.workspace_id <> ? AND (wl.lead_id = ? OR l.phone = ?)
    `).all(wsId, leadId, lead.phone) as unknown as Array<{ id: number; name: string }>;

    const blacklisted = Boolean(db.prepare('SELECT 1 FROM opt_out_blacklist WHERE phone = ?').get(lead.phone));

    db.prepare('INSERT OR IGNORE INTO workspace_leads (workspace_id, lead_id, assigned_at) VALUES (?, ?, ?)').run(
      wsId,
      leadId,
      new Date().toISOString(),
    );

    res.status(201).json({
      ok: true,
      workspaceId: wsId,
      leadId,
      sharedBlacklistHit: blacklisted,
      crossWorkspaceWarning: otherBranches.length > 0
        ? `هشدار اشتراک بین شعب: این شماره قبلاً در شعبه «${otherBranches.map((o) => o.name).join('، ')}» ثبت شده است.`
        : '',
      otherWorkspaces: otherBranches,
    });
  });

  app.get('/api/workspaces/:id/report', (req, res) => {
    const wsId = Number(req.params.id);
    const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(wsId) as { id: number; name: string; city: string; is_default: number } | undefined;
    if (!ws) return res.status(404).json({ error: 'شعبه یافت نشد.' });

    const stats = db.prepare(`
      SELECT
        COUNT(l.id) AS total_leads,
        SUM(CASE WHEN l.pipeline_stage = 'won' THEN 1 ELSE 0 END) AS won_leads,
        SUM(CASE WHEN l.pipeline_stage = 'won' THEN l.deal_value ELSE 0 END) AS revenue,
        SUM(CASE WHEN EXISTS (SELECT 1 FROM opt_out_blacklist b WHERE b.phone = l.phone) THEN 1 ELSE 0 END) AS blacklisted_count
      FROM leads l
      WHERE l.is_demo = 0 AND (
        l.id IN (SELECT lead_id FROM workspace_leads WHERE workspace_id = ?)
        OR (? <> '' AND l.city = ?)
      )
    `).get(wsId, ws.city, ws.city) as {
      total_leads: number;
      won_leads: number | null;
      revenue: number | null;
      blacklisted_count: number | null;
    };

    res.json({
      workspace: ws,
      sharedBlacklistEnforced: true,
      totalLeads: Number(stats.total_leads ?? 0),
      wonLeads: Number(stats.won_leads ?? 0),
      totalRevenue: Number(stats.revenue ?? 0),
      blacklistedOverlap: Number(stats.blacklisted_count ?? 0),
    });
  });
}
