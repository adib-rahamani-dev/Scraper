import type { DatabaseSync } from 'node:sqlite';
import type { Express } from 'express';
import { db } from './db.js';
import { addToBlacklist, ensureOutreachSchema, isPhoneBlacklisted } from './outreach-db.js';
import {
  INDUSTRY_OUTREACH_TEMPLATES,
  computeBestSendTimeHints,
  isWithinIranWorkingHours,
  resolveSafeDailyCap,
} from '../shared/outreach-library.js';
import { normalizeIranMobile } from '../shared/outreach.js';

export function ensureSequenceSchema(conn: DatabaseSync = db): void {
  ensureOutreachSchema();
  conn.exec(`
    CREATE TABLE IF NOT EXISTS outreach_sequences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      platform TEXT NOT NULL,
      daily_cap INTEGER NOT NULL DEFAULT 35,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outreach_sequence_steps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sequence_id INTEGER NOT NULL REFERENCES outreach_sequences(id) ON DELETE CASCADE,
      step_order INTEGER NOT NULL,
      delay_days INTEGER NOT NULL DEFAULT 0,
      variant TEXT NOT NULL DEFAULT 'A',
      template_key TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outreach_reply_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER,
      phone TEXT NOT NULL,
      platform TEXT NOT NULL,
      template_key TEXT NOT NULL DEFAULT '',
      variant TEXT NOT NULL DEFAULT 'A',
      sentiment TEXT NOT NULL DEFAULT 'neutral',
      opt_out INTEGER NOT NULL DEFAULT 0,
      replied_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_outreach_replies_template ON outreach_reply_events(template_key, variant);
  `);
}

export function installOutreachSequenceRoutes(app: Express): void {
  ensureSequenceSchema(db);

  app.get('/api/outreach/pro/templates', (req, res) => {
    const industry = typeof req.query.industry === 'string' ? req.query.industry : '';
    const templates = industry
      ? INDUSTRY_OUTREACH_TEMPLATES.filter((t) => t.industry === industry)
      : INDUSTRY_OUTREACH_TEMPLATES;
    res.json({ templates });
  });

  app.get('/api/outreach/pro/guard-status', (req, res) => {
    const platform = typeof req.query.platform === 'string' ? req.query.platform : 'whatsapp';
    const workingHours = isWithinIranWorkingHours();
    const safeDailyCap = resolveSafeDailyCap(platform);
    res.json({
      workingHours,
      platform,
      safeDailyCap,
      humanApprovalRequired: true,
      blastModeDisabled: true,
    });
  });

  app.get('/api/outreach/pro/sequences', (_req, res) => {
    const seqs = db.prepare('SELECT * FROM outreach_sequences ORDER BY id DESC').all() as unknown as Array<Record<string, unknown>>;
    const stepStmt = db.prepare('SELECT * FROM outreach_sequence_steps WHERE sequence_id = ? ORDER BY step_order ASC');
    res.json({
      sequences: seqs.map((s) => ({
        ...s,
        steps: stepStmt.all(Number(s.id)),
      })),
    });
  });

  app.post('/api/outreach/pro/sequences', (req, res) => {
    const body = (req.body ?? {}) as {
      name?: string;
      platform?: string;
      dailyCap?: number;
      steps?: Array<{ delayDays?: number; variant?: string; templateKey?: string; body?: string }>;
    };
    const name = String(body.name ?? '').trim().slice(0, 120);
    const platform = String(body.platform ?? 'whatsapp').trim();
    const steps = Array.isArray(body.steps) ? body.steps : [];
    if (!name || !steps.length) {
      return res.status(400).json({ error: 'نام دنباله و حداقل یک مرحله پیام الزامی است.' });
    }
    if (steps.length > 5) {
      return res.status(400).json({ error: 'حداکثر ۵ مرحله در هر دنباله مجاز است (ضداسپم).' });
    }
    const safeCap = resolveSafeDailyCap(platform, body.dailyCap);
    const now = new Date().toISOString();
    const info = db.prepare('INSERT INTO outreach_sequences (name, platform, daily_cap, active, created_at) VALUES (?, ?, ?, 1, ?)').run(
      name,
      platform,
      safeCap,
      now,
    );
    const seqId = Number(info.lastInsertRowid);
    const insertStep = db.prepare(
      'INSERT INTO outreach_sequence_steps (sequence_id, step_order, delay_days, variant, template_key, body) VALUES (?, ?, ?, ?, ?, ?)',
    );
    steps.forEach((step, idx) => {
      const delayDays = idx === 0 ? 0 : Math.max(1, Math.min(30, Math.trunc(Number(step.delayDays) || 2)));
      const variant = step.variant === 'B' ? 'B' : 'A';
      insertStep.run(seqId, idx + 1, delayDays, variant, String(step.templateKey ?? '').slice(0, 60), String(step.body ?? '').slice(0, 2000));
    });
    res.status(201).json({ ok: true, id: seqId, safeDailyCap: safeCap });
  });

  app.post('/api/outreach/pro/replies', (req, res) => {
    const body = (req.body ?? {}) as {
      leadId?: number;
      phone?: string;
      platform?: string;
      templateKey?: string;
      variant?: string;
      sentiment?: string;
      optOut?: boolean;
      repliedAt?: string;
    };
    const phone = normalizeIranMobile(String(body.phone ?? '')) || String(body.phone ?? '').replace(/\D/g, '');
    if (!phone) return res.status(400).json({ error: 'شماره تماس معتبر نیست.' });
    const optOut = Boolean(body.optOut || body.sentiment === 'opt-out');
    const repliedAt = body.repliedAt && Number.isFinite(Date.parse(body.repliedAt))
      ? new Date(body.repliedAt).toISOString()
      : new Date().toISOString();
    const variant = body.variant === 'B' ? 'B' : 'A';
    const sentiment = ['interested', 'question', 'not-interested', 'opt-out', 'neutral'].includes(String(body.sentiment ?? ''))
      ? String(body.sentiment)
      : 'neutral';

    db.prepare(
      'INSERT INTO outreach_reply_events (lead_id, phone, platform, template_key, variant, sentiment, opt_out, replied_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(body.leadId ?? null, phone, String(body.platform ?? 'whatsapp'), String(body.templateKey ?? ''), variant, sentiment, optOut ? 1 : 0, repliedAt);

    if (optOut && !isPhoneBlacklisted(phone)) {
      addToBlacklist(phone, 'درخواست لغو دریافت پیام (opt-out)', 'reply');
    }
    res.status(201).json({ ok: true, autoBlacklisted: optOut });
  });

  app.get('/api/outreach/pro/ab-stats', (_req, res) => {
    const rows = db.prepare(`
      SELECT
        template_key,
        variant,
        COUNT(*) AS replies,
        SUM(CASE WHEN sentiment = 'interested' THEN 1 ELSE 0 END) AS interested,
        SUM(CASE WHEN opt_out = 1 THEN 1 ELSE 0 END) AS opt_outs
      FROM outreach_reply_events
      GROUP BY template_key, variant
      ORDER BY interested DESC, replies DESC
    `).all();
    res.json({ stats: rows });
  });

  app.get('/api/outreach/pro/best-time', (_req, res) => {
    const rows = db.prepare('SELECT replied_at FROM outreach_reply_events ORDER BY replied_at DESC LIMIT 500').all() as unknown as Array<{
      replied_at: string;
    }>;
    res.json(computeBestSendTimeHints(rows.map((r) => r.replied_at)));
  });
}
