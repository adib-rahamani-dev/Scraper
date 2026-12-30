import { createHash } from 'node:crypto';
import type { Express } from 'express';
import { db } from './db.js';
import { ensureCrmSchema } from './crm-routes.js';
import { ensureOutreachSchema } from './outreach-db.js';

export type ConsentBasis = 'public-business' | 'direct-consent' | 'unknown';
const RETENTION_KEY = 'data_retention_policy_v1';

export function ensureComplianceSchema(): void {
  ensureCrmSchema(db);
  ensureOutreachSchema();
  const cols = db.prepare('PRAGMA table_info(leads)').all() as unknown as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'consent_basis')) {
    db.exec("ALTER TABLE leads ADD COLUMN consent_basis TEXT NOT NULL DEFAULT 'public-business';");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS compliance_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      subject_hash TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_compliance_audit_created ON compliance_audit_log(id DESC);
  `);
}

function logCompliance(action: string, subjectKey: string, detail: string): void {
  const hash = createHash('sha256').update(subjectKey).digest('hex').slice(0, 16);
  db.prepare('INSERT INTO compliance_audit_log (action, subject_hash, detail, created_at) VALUES (?, ?, ?, ?)').run(
    action.slice(0, 50),
    hash,
    detail.slice(0, 240),
    new Date().toISOString(),
  );
}

function tableExists(name: string): boolean {
  return Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

export function installComplianceRoutes(app: Express): void {
  ensureComplianceSchema();

  app.get('/api/compliance/overview', (_req, res) => {
    const byConsent = db.prepare('SELECT consent_basis, COUNT(*) AS count FROM leads WHERE is_demo = 0 GROUP BY consent_basis').all();
    const optOutCount = Number((db.prepare('SELECT COUNT(*) AS n FROM opt_out_blacklist').get() as { n: number }).n);
    const retentionRow = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(RETENTION_KEY) as { value: string } | undefined;
    const retention = retentionRow ? JSON.parse(retentionRow.value) : { retentionDays: 365, autoPurgeEnabled: false };
    res.json({ byConsent, optOutCount, retention });
  });

  app.post('/api/compliance/retention', (req, res) => {
    const b = (req.body ?? {}) as { retentionDays?: number; autoPurgeEnabled?: boolean };
    const policy = {
      retentionDays: Math.max(30, Math.min(3650, Math.trunc(Number(b.retentionDays) || 365))),
      autoPurgeEnabled: Boolean(b.autoPurgeEnabled),
      updatedAt: new Date().toISOString(),
    };
    db.prepare(`
      INSERT INTO app_settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(RETENTION_KEY, JSON.stringify(policy));
    logCompliance('retention_updated', 'policy', `retentionDays=${policy.retentionDays} autoPurge=${policy.autoPurgeEnabled}`);
    res.json({ ok: true, retention: policy });
  });

  app.patch('/api/compliance/leads/:id/consent', (req, res) => {
    const id = Number(req.params.id);
    const basis = String((req.body as { basis?: unknown })?.basis ?? '') as ConsentBasis;
    if (!['public-business', 'direct-consent', 'unknown'].includes(basis)) {
      return res.status(400).json({ error: 'مبنای رضایت معتبر نیست.' });
    }
    const lead = db.prepare('SELECT id, phone FROM leads WHERE id = ?').get(id) as { id: number; phone: string } | undefined;
    if (!lead) return res.status(404).json({ error: 'سرنخ یافت نشد.' });
    db.prepare('UPDATE leads SET consent_basis = ? WHERE id = ?').run(basis, id);
    logCompliance('consent_updated', lead.phone, `basis=${basis}`);
    res.json({ ok: true, id, basis });
  });

  app.get('/api/compliance/leads/:id/export', (req, res) => {
    const id = Number(req.params.id);
    const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(id) as { id: number; phone: string } | undefined;
    if (!lead) return res.status(404).json({ error: 'سرنخ یافت نشد.' });
    const events = tableExists('lead_events') ? db.prepare('SELECT * FROM lead_events WHERE lead_id = ?').all(id) : [];
    const reminders = tableExists('lead_reminders') ? db.prepare('SELECT * FROM lead_reminders WHERE lead_id = ?').all(id) : [];
    const enrichment = tableExists('lead_enrichment') ? db.prepare('SELECT * FROM lead_enrichment WHERE lead_id = ?').all(id) : [];
    const tags = tableExists('lead_tags') ? db.prepare('SELECT * FROM lead_tags WHERE lead_id = ?').all(id) : [];
    logCompliance('data_exported', lead.phone, `leadId=${id}`);
    res.json({ schema: 'lead-radar-dsar-v1', exportedAt: new Date().toISOString(), lead, events, reminders, enrichment, tags });
  });

  app.delete('/api/compliance/leads/:id/erase', (req, res) => {
    const id = Number(req.params.id);
    const lead = db.prepare('SELECT id, phone FROM leads WHERE id = ?').get(id) as { id: number; phone: string } | undefined;
    if (!lead) return res.status(404).json({ error: 'سرنخ یافت نشد.' });
    db.exec('BEGIN IMMEDIATE;');
    try {
      for (const tbl of ['lead_events', 'lead_reminders', 'lead_enrichment', 'lead_tags', 'team_assignments', 'team_outreach_claims', 'workspace_leads']) {
        if (tableExists(tbl)) db.prepare(`DELETE FROM ${tbl} WHERE lead_id = ?`).run(id);
      }
      db.prepare('DELETE FROM leads WHERE id = ?').run(id);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
    // Log anonymized SHA-256 erasure proof (never keeps raw phone!)
    logCompliance('data_erased', lead.phone, `erased leadId=${id} permanently`);
    res.json({ ok: true, erasedLeadId: id, anonymizedProofRecorded: true });
  });

  app.get('/api/compliance/opt-outs', (_req, res) => {
    res.json({ optOuts: db.prepare('SELECT * FROM opt_out_blacklist ORDER BY created_at DESC LIMIT 200').all() });
  });

  app.get('/api/compliance/audit-trail', (_req, res) => {
    res.json({ entries: db.prepare('SELECT * FROM compliance_audit_log ORDER BY id DESC LIMIT 200').all() });
  });
}
