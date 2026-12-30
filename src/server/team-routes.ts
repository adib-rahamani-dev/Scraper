import type { Express } from 'express';
import { db } from './db.js';
import { ensureCrmSchema } from './crm-routes.js';

export type TeamRole = 'admin' | 'operator' | 'viewer';
export type TeamAction = 'read' | 'edit_lead' | 'outreach_claim' | 'assign' | 'manage_members' | 'delete_data';

const ROLE_PERMISSIONS: Record<TeamRole, Set<TeamAction>> = {
  admin: new Set(['read', 'edit_lead', 'outreach_claim', 'assign', 'manage_members', 'delete_data']),
  operator: new Set(['read', 'edit_lead', 'outreach_claim']),
  viewer: new Set(['read']),
};

export function hasTeamPermission(role: TeamRole, action: TeamAction): boolean {
  return ROLE_PERMISSIONS[role]?.has(action) ?? false;
}

export function ensureTeamSchema(): void {
  ensureCrmSchema(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS team_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'operator', 'viewer')) DEFAULT 'operator',
      active INTEGER NOT NULL DEFAULT 1,
      last_assigned_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_assignments (
      lead_id INTEGER PRIMARY KEY,
      member_id INTEGER NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
      assigned_by INTEGER,
      assigned_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_outreach_claims (
      lead_id INTEGER PRIMARY KEY,
      member_id INTEGER NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
      phone TEXT NOT NULL,
      claimed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS team_activity_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL DEFAULT '',
      target_id TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_team_activity_created ON team_activity_log(id DESC);
  `);
}

function logTeamActivity(memberId: number | null, action: string, targetType: string, targetId: string | number, detail: string): void {
  db.prepare(`
    INSERT INTO team_activity_log (member_id, action, target_type, target_id, detail, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(memberId, action.slice(0, 60), targetType.slice(0, 40), String(targetId).slice(0, 60), detail.slice(0, 260), new Date().toISOString());
}

export function assignLeadsRoundRobin(leadIds: number[], assignedBy: number | null = null): Array<{ leadId: number; memberId: number; memberName: string }> {
  ensureTeamSchema();
  const cleanIds = [...new Set(leadIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (!cleanIds.length) throw new Error('حداقل یک سرنخ برای تخصیص انتخاب کنید.');

  const operators = db.prepare(`
    SELECT id, name, last_assigned_at FROM team_members
    WHERE active = 1 AND role IN ('operator', 'admin')
    ORDER BY CASE role WHEN 'operator' THEN 0 ELSE 1 END, last_assigned_at ASC, id ASC
  `).all() as unknown as Array<{ id: number; name: string; last_assigned_at: string }>;

  if (!operators.length) {
    throw new Error('هیچ اپراتور فعالی برای تخصیص سرنخ تعریف نشده است.');
  }

  const upsertAssign = db.prepare(`
    INSERT INTO team_assignments (lead_id, member_id, assigned_by, assigned_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(lead_id) DO UPDATE SET member_id = excluded.member_id, assigned_by = excluded.assigned_by, assigned_at = excluded.assigned_at
  `);
  const touchMember = db.prepare('UPDATE team_members SET last_assigned_at = ? WHERE id = ?');

  const results: Array<{ leadId: number; memberId: number; memberName: string }> = [];
  db.exec('BEGIN IMMEDIATE;');
  try {
    cleanIds.forEach((leadId, idx) => {
      const target = operators[idx % operators.length]!;
      const stamp = new Date(Date.now() + idx).toISOString();
      upsertAssign.run(leadId, target.id, assignedBy, stamp);
      touchMember.run(stamp, target.id);
      logTeamActivity(assignedBy, 'assign_lead', 'lead', leadId, `تخصیص به ${target.name} (چرخشی)`);
      results.push({ leadId, memberId: target.id, memberName: target.name });
    });
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return results;
}

export function claimLeadForOutreach(
  leadId: number,
  memberId: number,
): { ok: true; leadId: number; memberId: number } | { ok: false; conflict: true; claimedByName: string; claimedAt: string; messageFa: string } {
  ensureTeamSchema();
  const member = db.prepare('SELECT id, name, role, active FROM team_members WHERE id = ?').get(memberId) as { id: number; name: string; role: TeamRole; active: number } | undefined;
  if (!member || !member.active) throw new Error('عضو تیم یافت نشد یا غیرفعال است.');
  if (!hasTeamPermission(member.role, 'outreach_claim')) {
    throw new Error('نقش «بیننده (viewer)» اجازهٔ شروع پیام یا رزرو سرنخ ندارد.');
  }

  const lead = db.prepare('SELECT id, phone FROM leads WHERE id = ?').get(leadId) as { id: number; phone: string } | undefined;
  if (!lead) throw new Error('سرنخ یافت نشد.');

  const existing = db.prepare(`
    SELECT c.member_id, c.claimed_at, m.name
    FROM team_outreach_claims c
    LEFT JOIN team_members m ON m.id = c.member_id
    WHERE c.lead_id = ? OR c.phone = ?
    LIMIT 1
  `).get(leadId, lead.phone) as { member_id: number; claimed_at: string; name?: string } | undefined;

  if (existing && existing.member_id !== memberId) {
    const owner = existing.name || `کاربر #${existing.member_id}`;
    return {
      ok: false,
      conflict: true,
      claimedByName: owner,
      claimedAt: existing.claimed_at,
      messageFa: `جلوگیری از تماس تکراری: این سرنخ قبلاً توسط «${owner}» رزرو یا پیگیری شده است.`,
    };
  }

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO team_outreach_claims (lead_id, member_id, phone, claimed_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(lead_id) DO NOTHING
  `).run(leadId, memberId, lead.phone, now);

  if (!existing) {
    logTeamActivity(memberId, 'outreach_claim', 'lead', leadId, `رزرو سرنخ برای تماس توسط ${member.name}`);
  }
  return { ok: true, leadId, memberId };
}

export function installTeamRoutes(app: Express): void {
  ensureTeamSchema();

  app.get('/api/team/overview', (_req, res) => {
    const members = db.prepare('SELECT * FROM team_members ORDER BY id ASC').all();
    res.json({
      cloudSyncEnabled: false,
      networkMode: 'local-network-only',
      members,
    });
  });

  app.get('/api/team/members', (_req, res) => {
    const members = db.prepare('SELECT * FROM team_members ORDER BY id ASC').all();
    res.json({ members });
  });

  app.post('/api/team/members', (req, res) => {
    const b = (req.body ?? {}) as { name?: string; role?: string };
    const name = String(b.name ?? '').trim().slice(0, 80);
    if (name.length < 2) return res.status(400).json({ error: 'نام عضو تیم حداقل ۲ نویسه باشد.' });
    const role: TeamRole = b.role === 'admin' || b.role === 'viewer' ? b.role : 'operator';
    const info = db.prepare('INSERT INTO team_members (name, role, active, created_at) VALUES (?, ?, 1, ?)').run(
      name,
      role,
      new Date().toISOString(),
    );
    const id = Number(info.lastInsertRowid);
    logTeamActivity(id, 'member_added', 'member', id, `افزودن عضو «${name}» با نقش ${role}`);
    res.status(201).json({ ok: true, id, name, role, active: 1 });
  });

  app.patch('/api/team/members/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM team_members WHERE id = ?').get(id) as { name: string; role: TeamRole; active: number } | undefined;
    if (!existing) return res.status(404).json({ error: 'عضو تیم یافت نشد.' });
    const b = (req.body ?? {}) as { role?: string; active?: boolean };
    const role: TeamRole = b.role === 'admin' || b.role === 'operator' || b.role === 'viewer' ? b.role : existing.role;
    const active = b.active === undefined ? existing.active : b.active ? 1 : 0;
    db.prepare('UPDATE team_members SET role = ?, active = ? WHERE id = ?').run(role, active, id);
    logTeamActivity(id, 'member_updated', 'member', id, `به‌روزرسانی نقش=${role} فعال=${active}`);
    res.json({ ok: true, id, role, active });
  });

  app.post('/api/team/assign', (req, res) => {
    try {
      const b = (req.body ?? {}) as { leadIds?: number[]; memberId?: number; mode?: string; assignedBy?: number };
      const leadIds = Array.isArray(b.leadIds) ? b.leadIds.map(Number) : [];
      if (b.mode === 'round-robin' || !b.memberId) {
        const assigned = assignLeadsRoundRobin(leadIds, b.assignedBy ?? null);
        return res.json({ ok: true, mode: 'round-robin', assigned });
      }
      const member = db.prepare('SELECT id, name, active FROM team_members WHERE id = ?').get(Number(b.memberId)) as { id: number; name: string; active: number } | undefined;
      if (!member || !member.active) return res.status(404).json({ error: 'عضو تیم فعال نیست.' });
      const stmt = db.prepare(`
        INSERT INTO team_assignments (lead_id, member_id, assigned_by, assigned_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(lead_id) DO UPDATE SET member_id = excluded.member_id, assigned_by = excluded.assigned_by, assigned_at = excluded.assigned_at
      `);
      const now = new Date().toISOString();
      for (const lid of leadIds.filter((x) => Number.isInteger(x) && x > 0)) {
        stmt.run(lid, member.id, b.assignedBy ?? null, now);
        logTeamActivity(b.assignedBy ?? null, 'assign_lead', 'lead', lid, `تخصیص به ${member.name}`);
      }
      res.json({ ok: true, mode: 'manual', memberId: member.id, count: leadIds.length });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تخصیص سرنخ ناموفق بود.' });
    }
  });

  app.post('/api/team/outreach-claim', (req, res) => {
    try {
      const b = (req.body ?? {}) as { leadId?: number; memberId?: number };
      const result = claimLeadForOutreach(Number(b.leadId), Number(b.memberId));
      if (!result.ok) return res.status(409).json(result);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'رزرو سرنخ ناموفق بود.' });
    }
  });

  app.get('/api/team/activity', (req, res) => {
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    const rows = db.prepare(`
      SELECT a.id, a.member_id, m.name as member_name, a.action, a.target_type, a.target_id, a.detail, a.created_at
      FROM team_activity_log a
      LEFT JOIN team_members m ON m.id = a.member_id
      ORDER BY a.id DESC
      LIMIT ?
    `).all(limit);
    res.json({ activity: rows });
  });

  app.get('/api/team/stats', (_req, res) => {
    const rows = db.prepare(`
      SELECT
        m.id,
        m.name,
        m.role,
        m.active,
        (SELECT COUNT(*) FROM team_assignments a WHERE a.member_id = m.id) AS assigned_count,
        (SELECT COUNT(*) FROM team_outreach_claims c WHERE c.member_id = m.id) AS claimed_count,
        (SELECT COUNT(*) FROM team_assignments a JOIN leads l ON l.id = a.lead_id WHERE a.member_id = m.id AND l.pipeline_stage = 'won') AS won_count,
        (SELECT COUNT(*) FROM team_activity_log t WHERE t.member_id = m.id) AS actions_count
      FROM team_members m
      ORDER BY won_count DESC, assigned_count DESC, m.id ASC
    `).all();
    res.json({ stats: rows });
  });
}
