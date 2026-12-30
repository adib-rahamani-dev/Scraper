import type { DatabaseSync } from 'node:sqlite';
import type { Express } from 'express';
import { db } from './db.js';

export const PIPELINE_STAGES = ['new', 'contacted', 'replied', 'interested', 'negotiating', 'won', 'lost'] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export const PIPELINE_STAGE_LABELS_FA: Record<PipelineStage, string> = {
  new: 'جدید',
  contacted: 'تماس گرفته‌شده',
  replied: 'پاسخ داده',
  interested: 'علاقه‌مند',
  negotiating: 'در حال مذاکره',
  won: 'موفق / فروش',
  lost: 'از دست رفته',
};

const VALID_STAGES = new Set<string>(PIPELINE_STAGES);

export function ensureCrmSchema(conn: DatabaseSync = db): void {
  const cols = conn.prepare('PRAGMA table_info(leads)').all() as unknown as Array<{ name: string }>;
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('pipeline_stage')) {
    conn.exec("ALTER TABLE leads ADD COLUMN pipeline_stage TEXT NOT NULL DEFAULT 'new';");
  }
  if (!names.has('deal_value')) {
    conn.exec('ALTER TABLE leads ADD COLUMN deal_value REAL NOT NULL DEFAULT 0;');
  }
  if (!names.has('cost_value')) {
    conn.exec('ALTER TABLE leads ADD COLUMN cost_value REAL NOT NULL DEFAULT 0;');
  }
  if (!names.has('crm_updated_at')) {
    conn.exec("ALTER TABLE leads ADD COLUMN crm_updated_at TEXT NOT NULL DEFAULT '';");
  }

  conn.exec(`
    CREATE TABLE IF NOT EXISTS lead_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      summary TEXT NOT NULL,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lead_events_lead ON lead_events(lead_id, id DESC);

    CREATE TABLE IF NOT EXISTS lead_reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      due_at TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_lead_reminders_due ON lead_reminders(done, due_at);

    CREATE TABLE IF NOT EXISTS lead_tags (
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      tag TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (lead_id, tag)
    );

    CREATE TABLE IF NOT EXISTS crm_saved_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      filters_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
  `);
}

export function recordLeadEvent(
  conn: DatabaseSync,
  leadId: number,
  kind: 'collected' | 'messaged' | 'replied' | 'stage_change' | 'note_added' | 'reminder_created' | 'reminder_done' | 'tag_added',
  summary: string,
  meta: Record<string, unknown> = {},
): void {
  conn.prepare(
    'INSERT INTO lead_events (lead_id, kind, summary, meta_json, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(leadId, kind, summary.slice(0, 300), JSON.stringify(meta), new Date().toISOString());
}

function legacyStatusForStage(stage: PipelineStage): 'new' | 'qualified' | 'contacted' | 'excluded' {
  if (stage === 'new') return 'new';
  if (stage === 'lost') return 'excluded';
  if (stage === 'contacted' || stage === 'replied') return 'contacted';
  return 'qualified';
}

export function installCrmRoutes(app: Express): void {
  ensureCrmSchema(db);

  app.get('/api/crm/pipeline', (_req, res) => {
    const rows = db.prepare(`
      SELECT id, title, phone, city, category, source, score, status, pipeline_stage, deal_value, cost_value, note, discovered_at, crm_updated_at
      FROM leads
      WHERE is_demo = 0
      ORDER BY score DESC, id DESC
      LIMIT 500
    `).all() as unknown as Array<Record<string, unknown>>;

    const tagsRows = db.prepare('SELECT lead_id, tag FROM lead_tags').all() as unknown as Array<{ lead_id: number; tag: string }>;
    const tagsByLead = new Map<number, string[]>();
    for (const t of tagsRows) {
      const list = tagsByLead.get(t.lead_id) ?? [];
      list.push(t.tag);
      tagsByLead.set(t.lead_id, list);
    }

    const stages: Record<PipelineStage, { labelFa: string; count: number; totalDealValue: number; leads: Array<Record<string, unknown>> }> = {
      new: { labelFa: PIPELINE_STAGE_LABELS_FA.new, count: 0, totalDealValue: 0, leads: [] },
      contacted: { labelFa: PIPELINE_STAGE_LABELS_FA.contacted, count: 0, totalDealValue: 0, leads: [] },
      replied: { labelFa: PIPELINE_STAGE_LABELS_FA.replied, count: 0, totalDealValue: 0, leads: [] },
      interested: { labelFa: PIPELINE_STAGE_LABELS_FA.interested, count: 0, totalDealValue: 0, leads: [] },
      negotiating: { labelFa: PIPELINE_STAGE_LABELS_FA.negotiating, count: 0, totalDealValue: 0, leads: [] },
      won: { labelFa: PIPELINE_STAGE_LABELS_FA.won, count: 0, totalDealValue: 0, leads: [] },
      lost: { labelFa: PIPELINE_STAGE_LABELS_FA.lost, count: 0, totalDealValue: 0, leads: [] },
    };

    for (const r of rows) {
      const rawStage = String(r.pipeline_stage || 'new');
      const stage: PipelineStage = VALID_STAGES.has(rawStage) ? (rawStage as PipelineStage) : 'new';
      const bucket = stages[stage];
      bucket.count++;
      bucket.totalDealValue += Number(r.deal_value ?? 0);
      bucket.leads.push({ ...r, pipelineStage: stage, tags: tagsByLead.get(Number(r.id)) ?? [] });
    }

    res.json({ stages, order: PIPELINE_STAGES });
  });

  app.patch('/api/crm/leads/:id/stage', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'شناسه سرنخ معتبر نیست.' });
    const body = (req.body ?? {}) as { stage?: string; dealValue?: number; costValue?: number; note?: string };
    const stage = String(body.stage ?? '').trim() as PipelineStage;
    if (!VALID_STAGES.has(stage)) return res.status(400).json({ error: 'مرحله فروش انتخاب‌شده معتبر نیست.' });

    const existing = db.prepare('SELECT id, pipeline_stage, deal_value, cost_value, note FROM leads WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) return res.status(404).json({ error: 'سرنخ یافت نشد.' });

    const dealValue = body.dealValue !== undefined ? Math.max(0, Number(body.dealValue) || 0) : Number(existing.deal_value ?? 0);
    const costValue = body.costValue !== undefined ? Math.max(0, Number(body.costValue) || 0) : Number(existing.cost_value ?? 0);
    const now = new Date().toISOString();
    const mappedStatus = legacyStatusForStage(stage);

    db.prepare('UPDATE leads SET pipeline_stage = ?, status = ?, deal_value = ?, cost_value = ?, crm_updated_at = ? WHERE id = ?').run(
      stage,
      mappedStatus,
      dealValue,
      costValue,
      now,
      id,
    );

    const prevStage = String(existing.pipeline_stage || 'new') as PipelineStage;
    recordLeadEvent(db, id, 'stage_change', `تغییر وضعیت از «${PIPELINE_STAGE_LABELS_FA[prevStage] ?? prevStage}» به «${PIPELINE_STAGE_LABELS_FA[stage]}»`, {
      from: prevStage,
      to: stage,
      dealValue,
    });
    if (stage === 'replied') {
      recordLeadEvent(db, id, 'replied', 'پاسخ مشتری ثبت شد');
    }
    if (body.note && String(body.note).trim()) {
      const cleanNote = String(body.note).trim().slice(0, 1000);
      const merged = [String(existing.note ?? '').trim(), cleanNote].filter(Boolean).join('\n').slice(0, 4000);
      db.prepare('UPDATE leads SET note = ? WHERE id = ?').run(merged, id);
      recordLeadEvent(db, id, 'note_added', cleanNote);
    }

    res.json({ ok: true, id, stage, status: mappedStatus, dealValue, costValue });
  });

  app.get('/api/crm/leads/:id/timeline', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'شناسه سرنخ معتبر نیست.' });
    const lead = db.prepare('SELECT id, title, discovered_at FROM leads WHERE id = ?').get(id) as { id: number; title: string; discovered_at: string } | undefined;
    if (!lead) return res.status(404).json({ error: 'سرنخ یافت نشد.' });

    const events = db.prepare('SELECT id, kind, summary, meta_json, created_at FROM lead_events WHERE lead_id = ? ORDER BY id DESC LIMIT 100').all(id) as unknown as Array<{
      id: number;
      kind: string;
      summary: string;
      meta_json: string;
      created_at: string;
    }>;

    const tags = (db.prepare('SELECT tag FROM lead_tags WHERE lead_id = ? ORDER BY tag').all(id) as unknown as Array<{ tag: string }>).map((t) => t.tag);
    const reminders = db.prepare('SELECT id, title, due_at, done, completed_at FROM lead_reminders WHERE lead_id = ? ORDER BY due_at ASC').all(id);

    const timeline = [
      ...events.map((e) => ({ id: e.id, kind: e.kind, summary: e.summary, meta: JSON.parse(e.meta_json || '{}'), createdAt: e.created_at })),
      { id: 0, kind: 'collected', summary: `ثبت سرنخ «${lead.title}» در بانک محلی`, meta: {}, createdAt: lead.discovered_at },
    ];
    res.json({ leadId: id, tags, reminders, timeline });
  });

  app.post('/api/crm/leads/:id/notes', (req, res) => {
    const id = Number(req.params.id);
    const text = String((req.body as { text?: unknown })?.text ?? '').trim();
    if (!text) return res.status(400).json({ error: 'متن یادداشت خالی است.' });
    const existing = db.prepare('SELECT note FROM leads WHERE id = ?').get(id) as { note?: string } | undefined;
    if (!existing) return res.status(404).json({ error: 'سرنخ یافت نشد.' });
    const merged = [String(existing.note ?? '').trim(), text].filter(Boolean).join('\n').slice(0, 4000);
    db.prepare('UPDATE leads SET note = ?, crm_updated_at = ? WHERE id = ?').run(merged, new Date().toISOString(), id);
    recordLeadEvent(db, id, 'note_added', text);
    res.status(201).json({ ok: true, note: merged });
  });

  app.post('/api/crm/leads/:id/tags', (req, res) => {
    const id = Number(req.params.id);
    const tag = String((req.body as { tag?: unknown })?.tag ?? '').trim().slice(0, 40);
    if (!tag) return res.status(400).json({ error: 'نام برچسب معتبر نیست.' });
    const exists = db.prepare('SELECT id FROM leads WHERE id = ?').get(id);
    if (!exists) return res.status(404).json({ error: 'سرنخ یافت نشد.' });
    db.prepare('INSERT OR IGNORE INTO lead_tags (lead_id, tag, created_at) VALUES (?, ?, ?)').run(id, tag, new Date().toISOString());
    recordLeadEvent(db, id, 'tag_added', `افزودن برچسب «${tag}»`);
    res.status(201).json({ ok: true, tag });
  });

  app.delete('/api/crm/leads/:id/tags/:tag', (req, res) => {
    db.prepare('DELETE FROM lead_tags WHERE lead_id = ? AND tag = ?').run(Number(req.params.id), String(req.params.tag));
    res.json({ ok: true });
  });

  app.post('/api/crm/leads/:id/reminders', (req, res) => {
    const id = Number(req.params.id);
    const body = (req.body ?? {}) as { title?: string; dueAt?: string };
    const title = String(body.title ?? '').trim().slice(0, 160);
    const dueAt = String(body.dueAt ?? '').trim();
    if (!title || !Number.isFinite(Date.parse(dueAt))) {
      return res.status(400).json({ error: 'عنوان و تاریخ پیگیری معتبر الزامی است.' });
    }
    const exists = db.prepare('SELECT id FROM leads WHERE id = ?').get(id);
    if (!exists) return res.status(404).json({ error: 'سرنخ یافت نشد.' });
    const result = db.prepare('INSERT INTO lead_reminders (lead_id, title, due_at, done, created_at) VALUES (?, ?, ?, 0, ?)').run(
      id,
      title,
      new Date(dueAt).toISOString(),
      new Date().toISOString(),
    );
    recordLeadEvent(db, id, 'reminder_created', `یادآوری پیگیری: ${title}`, { dueAt });
    res.status(201).json({ ok: true, id: Number(result.lastInsertRowid) });
  });

  app.post('/api/crm/reminders/:id/complete', (req, res) => {
    const rid = Number(req.params.id);
    const row = db.prepare('SELECT id, lead_id, title FROM lead_reminders WHERE id = ?').get(rid) as { id: number; lead_id: number; title: string } | undefined;
    if (!row) return res.status(404).json({ error: 'یادآوری یافت نشد.' });
    db.prepare('UPDATE lead_reminders SET done = 1, completed_at = ? WHERE id = ?').run(new Date().toISOString(), rid);
    recordLeadEvent(db, row.lead_id, 'reminder_done', `انجام پیگیری: ${row.title}`);
    res.json({ ok: true });
  });

  app.get('/api/crm/reminders/today', (_req, res) => {
    const now = new Date();
    const endOfDay = new Date(now);
    endOfDay.setHours(23, 59, 59, 999);
    const rows = db.prepare(`
      SELECT r.id, r.lead_id, r.title, r.due_at, l.title as lead_title, l.phone, l.pipeline_stage
      FROM lead_reminders r
      JOIN leads l ON l.id = r.lead_id
      WHERE r.done = 0 AND r.due_at <= ?
      ORDER BY r.due_at ASC
    `).all(endOfDay.toISOString()) as unknown as Array<{
      id: number;
      lead_id: number;
      title: string;
      due_at: string;
      lead_title: string;
      phone: string;
      pipeline_stage: string;
    }>;
    const overdue = rows.filter((r) => Date.parse(r.due_at) < now.getTime());
    const today = rows.filter((r) => Date.parse(r.due_at) >= now.getTime());
    res.json({ overdueCount: overdue.length, todayCount: today.length, overdue, today });
  });

  app.get('/api/crm/views', (_req, res) => {
    const rows = db.prepare('SELECT id, name, filters_json, created_at FROM crm_saved_views ORDER BY id DESC').all() as unknown as Array<{
      id: number;
      name: string;
      filters_json: string;
      created_at: string;
    }>;
    res.json({ views: rows.map((r) => ({ id: r.id, name: r.name, filters: JSON.parse(r.filters_json || '{}'), createdAt: r.created_at })) });
  });

  app.post('/api/crm/views', (req, res) => {
    const body = (req.body ?? {}) as { name?: string; filters?: Record<string, unknown> };
    const name = String(body.name ?? '').trim().slice(0, 80);
    if (!name) return res.status(400).json({ error: 'نام نمای ذخیره‌شده الزامی است.' });
    const result = db.prepare('INSERT INTO crm_saved_views (name, filters_json, created_at) VALUES (?, ?, ?)').run(
      name,
      JSON.stringify(body.filters ?? {}),
      new Date().toISOString(),
    );
    res.status(201).json({ ok: true, id: Number(result.lastInsertRowid), name });
  });

  app.delete('/api/crm/views/:id', (req, res) => {
    db.prepare('DELETE FROM crm_saved_views WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });
}
