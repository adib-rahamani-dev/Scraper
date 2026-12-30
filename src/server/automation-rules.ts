import type { Express } from 'express';
import { db } from './db.js';
import { ensureCrmSchema, recordLeadEvent } from './crm-routes.js';

export function ensureAutomationSchema(): void {
  ensureCrmSchema(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS automation_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rule_key TEXT UNIQUE,
      name TEXT NOT NULL,
      trigger_kind TEXT NOT NULL,
      action_kind TEXT NOT NULL,
      paused INTEGER NOT NULL DEFAULT 0,
      auto_send_allowed INTEGER NOT NULL DEFAULT 0,
      daily_cap INTEGER NOT NULL DEFAULT 10,
      description_fa TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automation_execution_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rule_id INTEGER NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
      lead_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      draft_text TEXT NOT NULL DEFAULT '',
      approval_required INTEGER NOT NULL DEFAULT 1,
      approved_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auto_log_rule_day ON automation_execution_log(rule_id, created_at);
  `);

  const count = Number((db.prepare('SELECT COUNT(*) AS n FROM automation_rules').get() as { n: number }).n);
  if (count === 0) {
    const now = new Date().toISOString();
    const ins = db.prepare(`
      INSERT INTO automation_rules (rule_key, name, trigger_kind, action_kind, paused, auto_send_allowed, daily_cap, description_fa, created_at)
      VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?)
    `);
    ins.run(
      'hot_lead_reminder_draft',
      'سرنخ داغ جدید ← یادآوری و پیش‌نویس',
      'new_hot_lead',
      'reminder_and_draft',
      15,
      'برای هر سرنخ داغ (امتیاز ۷۵+) یک یادآوری تماس و پیش‌نویس پیام اولیه (نیازمند تأیید انسانی) می‌سازد.',
      now,
    );
    ins.run(
      'no_reply_3d_followup',
      'بدون پاسخ در ۳ روز ← کار پیگیری',
      'no_reply_3d',
      'followup_task',
      20,
      'سرنخ‌هایی که ۳ روز از تماس گذشته و پاسخی نداده‌اند را به صف پیگیری امروز اضافه می‌کند.',
      now,
    );
    ins.run(
      'won_thankyou_review',
      'موفقیت فروش (Won) ← پیش‌نویس تشکر و نظر',
      'deal_won',
      'thankyou_and_review_draft',
      15,
      'پس از ثبت فروش موفق، پیش‌نویس پیام تشکر و درخواست ثبت نظر محترمانه آماده می‌کند (ارسال فقط پس از تأیید شما).',
      now,
    );
  }
}

export function evaluateAutomationRules(): { processed: number; drafted: number; tasksCreated: number; skippedCap: number } {
  ensureAutomationSchema();
  const rules = db.prepare('SELECT * FROM automation_rules WHERE paused = 0 ORDER BY id ASC').all() as unknown as Array<{
    id: number;
    trigger_kind: string;
    action_kind: string;
    daily_cap: number;
    auto_send_allowed: number;
  }>;

  const dayStart = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
  let processed = 0;
  let drafted = 0;
  let tasksCreated = 0;
  let skippedCap = 0;

  for (const rule of rules) {
    const usedToday = Number((db.prepare(
      'SELECT COUNT(*) AS n FROM automation_execution_log WHERE rule_id = ? AND created_at >= ?',
    ).get(rule.id, dayStart) as { n: number }).n);
    const remaining = Math.max(0, rule.daily_cap - usedToday);

    let candidates: Array<{ id: number; title: string; city: string; score: number }> = [];
    if (rule.trigger_kind === 'new_hot_lead') {
      candidates = db.prepare(`
        SELECT id, title, city, score FROM leads
        WHERE is_demo = 0 AND score >= 75 AND pipeline_stage = 'new'
          AND id NOT IN (SELECT lead_id FROM automation_execution_log WHERE rule_id = ?)
        LIMIT 50
      `).all(rule.id) as unknown as typeof candidates;
    } else if (rule.trigger_kind === 'no_reply_3d') {
      const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000).toISOString();
      candidates = db.prepare(`
        SELECT id, title, city, score FROM leads
        WHERE is_demo = 0 AND pipeline_stage = 'contacted' AND crm_updated_at <> '' AND crm_updated_at <= ?
          AND id NOT IN (SELECT lead_id FROM automation_execution_log WHERE rule_id = ?)
        LIMIT 50
      `).all(threeDaysAgo, rule.id) as unknown as typeof candidates;
    } else if (rule.trigger_kind === 'deal_won') {
      candidates = db.prepare(`
        SELECT id, title, city, score FROM leads
        WHERE is_demo = 0 AND pipeline_stage = 'won'
          AND id NOT IN (SELECT lead_id FROM automation_execution_log WHERE rule_id = ?)
        LIMIT 50
      `).all(rule.id) as unknown as typeof candidates;
    }

    const now = new Date().toISOString();
    let allowedLeft = remaining;
    for (const lead of candidates) {
      processed++;
      if (allowedLeft <= 0) {
        db.prepare('INSERT INTO automation_execution_log (rule_id, lead_id, status, draft_text, approval_required, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
          rule.id, lead.id, 'skipped_cap', '', now,
        );
        skippedCap++;
        continue;
      }
      allowedLeft--;
      if (rule.action_kind === 'reminder_and_draft') {
        const draft = `سلام، دربارهٔ مجموعه «${lead.title}» در ${lead.city || 'شهر شما'} پیشنهاد همکاری کوتاهی داشتیم. در صورت تمایل جزئیات را ارسال کنم. (لغو: ۰)`;
        db.prepare('INSERT INTO lead_reminders (lead_id, title, due_at, done, created_at) VALUES (?, ?, ?, 0, ?)').run(
          lead.id, `پیگیری سرنخ داغ: ${lead.title}`, now, now,
        );
        db.prepare('INSERT INTO automation_execution_log (rule_id, lead_id, status, draft_text, approval_required, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
          rule.id, lead.id, 'drafted', draft, now,
        );
        recordLeadEvent(db, lead.id, 'reminder_created', 'قانون خودکار: یادآوری + پیش‌نویس پیام (در انتظار تأیید)');
        drafted++;
        tasksCreated++;
      } else if (rule.action_kind === 'followup_task') {
        db.prepare('INSERT INTO lead_reminders (lead_id, title, due_at, done, created_at) VALUES (?, ?, ?, 0, ?)').run(
          lead.id, `پیگیری مجدد (۳ روز بدون پاسخ): ${lead.title}`, now, now,
        );
        db.prepare('INSERT INTO automation_execution_log (rule_id, lead_id, status, draft_text, approval_required, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
          rule.id, lead.id, 'task_created', '', now,
        );
        tasksCreated++;
      } else if (rule.action_kind === 'thankyou_and_review_draft') {
        const draft = `ممنون از اعتماد «${lead.title}» به ما! بسیار خوشحالیم که همکاری ما آغاز شد. اگر از خدمات راضی بودید، خوشحال می‌شویم نظرتان را با ما به اشتراک بگذارید.`;
        db.prepare('INSERT INTO automation_execution_log (rule_id, lead_id, status, draft_text, approval_required, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
          rule.id, lead.id, 'drafted', draft, now,
        );
        drafted++;
      }
    }
  }
  return { processed, drafted, tasksCreated, skippedCap };
}

export function installAutomationRoutes(app: Express): void {
  ensureAutomationSchema();

  app.get('/api/automations/rules', (_req, res) => {
    const rules = db.prepare('SELECT * FROM automation_rules ORDER BY id ASC').all();
    res.json({ rules });
  });

  app.patch('/api/automations/rules/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM automation_rules WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) return res.status(404).json({ error: 'قانون اتوماسیون یافت نشد.' });
    const b = (req.body ?? {}) as { paused?: boolean; autoSendAllowed?: boolean; dailyCap?: number };
    const paused = b.paused === undefined ? Number(existing.paused) : b.paused ? 1 : 0;
    const autoSendAllowed = b.autoSendAllowed === undefined ? Number(existing.auto_send_allowed) : b.autoSendAllowed ? 1 : 0;
    const dailyCap = b.dailyCap === undefined
      ? Number(existing.daily_cap)
      : Math.max(1, Math.min(25, Math.trunc(Number(b.dailyCap) || 10)));
    db.prepare('UPDATE automation_rules SET paused = ?, auto_send_allowed = ?, daily_cap = ? WHERE id = ?').run(
      paused, autoSendAllowed, dailyCap, id,
    );
    res.json({ ok: true, id, paused: Boolean(paused), autoSendAllowed: Boolean(autoSendAllowed), dailyCap });
  });

  app.post('/api/automations/evaluate', (_req, res) => {
    res.json({ ok: true, ...evaluateAutomationRules() });
  });

  app.get('/api/automations/logs', (_req, res) => {
    const logs = db.prepare(`
      SELECT l.*, r.name AS rule_name
      FROM automation_execution_log l
      JOIN automation_rules r ON r.id = l.rule_id
      ORDER BY l.id DESC
      LIMIT 100
    `).all();
    res.json({ logs });
  });

  app.post('/api/automations/logs/:id/approve', (req, res) => {
    const id = Number(req.params.id);
    db.prepare('UPDATE automation_execution_log SET approval_required = 0, approved_at = ? WHERE id = ?').run(
      new Date().toISOString(), id,
    );
    res.json({ ok: true, id });
  });
}
