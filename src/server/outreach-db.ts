import { db } from './db.js';
import {
  DEFAULT_OUTREACH_TEMPLATES,
  MESSENGER_PLATFORMS,
  normalizeIranMobile,
  renderOutreachMessage,
  type BlacklistEntry,
  type MessengerPlatform,
  type OutreachCampaign,
  type OutreachItem,
  type OutreachRecipientInput,
  type OutreachTemplate,
} from '../shared/outreach.js';
import { parseClampedInt } from '../shared/security.js';

const VALID_PLATFORMS = new Set<string>(MESSENGER_PLATFORMS.map((p) => p.id));

export function assertValidPlatform(platform: unknown): MessengerPlatform {
  const value = String(platform ?? '').trim();
  if (!VALID_PLATFORMS.has(value)) {
    throw new Error('پیام‌رسان انتخاب‌شده معتبر نیست.');
  }
  return value as MessengerPlatform;
}

function tehranDayStartUtcIso(now = new Date()): string {
  // Asia/Tehran is permanently UTC+03:30 (Iran abolished DST in 2022)
  const offsetMs = 3.5 * 60 * 60 * 1000;
  const tehranMs = now.getTime() + offsetMs;
  const tehranDate = new Date(tehranMs).toISOString().slice(0, 10);
  const startUtcMs = Date.parse(`${tehranDate}T00:00:00.000Z`) - offsetMs;
  return new Date(startUtcMs).toISOString();
}

export function ensureOutreachSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS outreach_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'all',
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outreach_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      platform TEXT NOT NULL,
      template_body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      total_count INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      min_delay_ms INTEGER NOT NULL DEFAULT 18000,
      max_delay_ms INTEGER NOT NULL DEFAULT 35000,
      batch_size INTEGER NOT NULL DEFAULT 15,
      batch_pause_ms INTEGER NOT NULL DEFAULT 90000,
      daily_limit INTEGER NOT NULL DEFAULT 80,
      last_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS outreach_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL REFERENCES outreach_campaigns(id) ON DELETE CASCADE,
      lead_id INTEGER,
      phone TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      rendered_text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      error_message TEXT NOT NULL DEFAULT '',
      sent_at TEXT,
      created_at TEXT NOT NULL,
      approved_by_human INTEGER NOT NULL DEFAULT 0,
      approved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS opt_out_blacklist (
      phone TEXT PRIMARY KEY,
      reason TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_outreach_items_campaign ON outreach_items(campaign_id, status);
    CREATE INDEX IF NOT EXISTS idx_outreach_items_phone ON outreach_items(phone);
  `);

  // Backward-compatible migration for existing outreach_items tables
  const cols = db.prepare('PRAGMA table_info(outreach_items)').all() as Array<{ name: string }>;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('approved_by_human')) {
    db.exec('ALTER TABLE outreach_items ADD COLUMN approved_by_human INTEGER NOT NULL DEFAULT 0');
  }
  if (!colNames.has('approved_at')) {
    db.exec('ALTER TABLE outreach_items ADD COLUMN approved_at TEXT');
  }

  const count = (db.prepare('SELECT COUNT(*) AS n FROM outreach_templates').get() as { n: number }).n;
  if (count === 0) {
    const now = new Date().toISOString();
    const stmt = db.prepare(
      'INSERT INTO outreach_templates (name, platform, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (const tpl of DEFAULT_OUTREACH_TEMPLATES) {
      stmt.run(tpl.name, tpl.platform, tpl.body, now, now);
    }
  }

  // Recover any campaigns left in 'running' state after an unexpected process shutdown
  db.prepare("UPDATE outreach_campaigns SET status = 'paused', last_message = 'صف در راه‌اندازی مجدد متوقف شد؛ قابل ادامه است.' WHERE status = 'running'").run();
  db.prepare("UPDATE outreach_items SET status = 'pending' WHERE status = 'sending'").run();
}

export function listOutreachTemplates(): OutreachTemplate[] {
  const rows = db.prepare('SELECT * FROM outreach_templates ORDER BY id DESC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    platform: String(r.platform) as MessengerPlatform | 'all',
    body: String(r.body),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));
}

export function saveOutreachTemplate(input: { id?: number; name: string; platform: MessengerPlatform | 'all'; body: string }): OutreachTemplate {
  const name = input.name.trim();
  const body = input.body.trim();
  const platform = input.platform === 'all' ? 'all' : assertValidPlatform(input.platform);
  if (name.length < 2 || name.length > 80) throw new Error('نام قالب باید بین ۲ تا ۸۰ کاراکتر باشد.');
  if (body.length < 4 || body.length > 4000) throw new Error('متن قالب باید بین ۴ تا ۴۰۰۰ کاراکتر باشد.');
  const now = new Date().toISOString();

  if (input.id) {
    const res = db.prepare('UPDATE outreach_templates SET name = ?, platform = ?, body = ?, updated_at = ? WHERE id = ?').run(
      name,
      platform,
      body,
      now,
      input.id,
    );
    if (Number(res.changes) === 0) throw new Error('قالب موردنظر یافت نشد.');
    return listOutreachTemplates().find((t) => t.id === input.id)!;
  }
  const info = db
    .prepare('INSERT INTO outreach_templates (name, platform, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(name, platform, body, now, now);
  return listOutreachTemplates().find((t) => t.id === Number(info.lastInsertRowid))!;
}

export function deleteOutreachTemplate(id: number): boolean {
  const res = db.prepare('DELETE FROM outreach_templates WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

function mapCampaign(r: Record<string, unknown>): OutreachCampaign {
  return {
    id: Number(r.id),
    name: String(r.name),
    platform: String(r.platform) as MessengerPlatform,
    templateBody: String(r.template_body),
    status: String(r.status) as OutreachCampaign['status'],
    totalCount: Number(r.total_count),
    sentCount: Number(r.sent_count),
    failedCount: Number(r.failed_count),
    skippedCount: Number(r.skipped_count),
    minDelayMs: Number(r.min_delay_ms),
    maxDelayMs: Number(r.max_delay_ms),
    batchSize: Number(r.batch_size),
    batchPauseMs: Number(r.batch_pause_ms),
    dailyLimit: Number(r.daily_limit),
    lastMessage: String(r.last_message ?? ''),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    finishedAt: r.finished_at ? String(r.finished_at) : null,
  };
}

function mapItem(r: Record<string, unknown>): OutreachItem {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    leadId: r.lead_id !== null && r.lead_id !== undefined ? Number(r.lead_id) : null,
    phone: String(r.phone),
    title: String(r.title ?? ''),
    city: String(r.city ?? ''),
    category: String(r.category ?? ''),
    source: String(r.source ?? ''),
    renderedText: String(r.rendered_text),
    status: String(r.status) as OutreachItem['status'],
    errorMessage: String(r.error_message ?? ''),
    sentAt: r.sent_at ? String(r.sent_at) : null,
    createdAt: String(r.created_at),
    approvedByHuman: Boolean(Number(r.approved_by_human ?? 0)),
    approvedAt: r.approved_at ? String(r.approved_at) : null,
  };
}

export function listBlacklist(): BlacklistEntry[] {
  const rows = db.prepare('SELECT phone, reason, source, created_at FROM opt_out_blacklist ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    phone: String(r.phone),
    reason: String(r.reason ?? ''),
    source: String(r.source ?? 'manual'),
    createdAt: String(r.created_at),
  }));
}

export function isPhoneBlacklisted(phone: string): boolean {
  const norm = normalizeIranMobile(phone);
  if (!norm) return false;
  const row = db.prepare('SELECT 1 AS hit FROM opt_out_blacklist WHERE phone = ?').get(norm) as { hit: number } | undefined;
  return Boolean(row);
}

export function addToBlacklist(phone: string, reason = 'درخواست لغو اشتراک / لیست سیاه', source = 'manual'): BlacklistEntry {
  const norm = normalizeIranMobile(phone);
  if (!norm) throw new Error('شماره موبایل معتبر نیست (09...).');
  const now = new Date().toISOString();
  const safeReason = String(reason || 'درخواست لغو اشتراک / لیست سیاه').trim().slice(0, 240);
  const safeSource = String(source || 'manual').trim().slice(0, 40);
  db.prepare(
    `INSERT INTO opt_out_blacklist (phone, reason, source, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(phone) DO UPDATE SET reason = excluded.reason, source = excluded.source`,
  ).run(norm, safeReason, safeSource, now);
  // Skip any currently pending items for this phone immediately
  db.prepare(
    `UPDATE outreach_items SET status = 'skipped', error_message = 'در لیست سیاه / لغو اشتراک'
     WHERE phone = ? AND status = 'pending'`,
  ).run(norm);
  return { phone: norm, reason: safeReason, source: safeSource, createdAt: now };
}

export function removeFromBlacklist(phone: string): boolean {
  const norm = normalizeIranMobile(phone);
  if (!norm) return false;
  const res = db.prepare('DELETE FROM opt_out_blacklist WHERE phone = ?').run(norm);
  return Number(res.changes) > 0;
}

export function hasPriorSentMessage(phone: string): boolean {
  const norm = normalizeIranMobile(phone);
  if (!norm) return false;
  const row = db.prepare("SELECT 1 AS hit FROM outreach_items WHERE phone = ? AND status = 'sent' LIMIT 1").get(norm) as { hit: number } | undefined;
  return Boolean(row);
}

export function approveOutreachItems(campaignId: number, itemIds?: number[]): number {
  const now = new Date().toISOString();
  if (Array.isArray(itemIds) && itemIds.length > 0) {
    const stmt = db.prepare(
      'UPDATE outreach_items SET approved_by_human = 1, approved_at = ? WHERE campaign_id = ? AND id = ? AND status IN (\'pending\', \'failed\')',
    );
    let updated = 0;
    for (const id of itemIds) {
      const res = stmt.run(now, campaignId, Number(id));
      updated += Number(res.changes);
    }
    return updated;
  }
  const res = db.prepare(
    "UPDATE outreach_items SET approved_by_human = 1, approved_at = ? WHERE campaign_id = ? AND status IN ('pending', 'failed')",
  ).run(now, campaignId);
  return Number(res.changes);
}

export function listOutreachCampaigns(): OutreachCampaign[] {
  const rows = db.prepare('SELECT * FROM outreach_campaigns ORDER BY id DESC LIMIT 100').all() as Array<Record<string, unknown>>;
  return rows.map(mapCampaign);
}

export function getOutreachCampaign(id: number): { campaign: OutreachCampaign; items: OutreachItem[] } | null {
  const row = db.prepare('SELECT * FROM outreach_campaigns WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  const itemRows = db
    .prepare('SELECT * FROM outreach_items WHERE campaign_id = ? ORDER BY id ASC')
    .all(id) as Array<Record<string, unknown>>;
  return { campaign: mapCampaign(row), items: itemRows.map(mapItem) };
}

export function createOutreachCampaign(params: {
  name: string;
  platform: MessengerPlatform;
  templateBody: string;
  recipients: OutreachRecipientInput[];
  minDelayMs?: number;
  maxDelayMs?: number;
  batchSize?: number;
  batchPauseMs?: number;
  dailyLimit?: number;
  firstMessageApproved?: boolean;
}): { campaign: OutreachCampaign; items: OutreachItem[]; blacklistedCount: number } {
  const platform = assertValidPlatform(params.platform);
  const name = params.name.trim() || `کمپین ${new Date().toLocaleDateString('fa-IR')}`;
  const templateBody = params.templateBody.trim();
  if (templateBody.length < 3 || templateBody.length > 4000) {
    throw new Error('متن پیام باید بین ۳ تا ۴۰۰۰ کاراکتر باشد.');
  }

  const seenPhones = new Set<string>();
  const validRecipients: Array<OutreachRecipientInput & { normalizedPhone: string }> = [];
  for (const r of params.recipients) {
    const mobile = normalizeIranMobile(String(r.phone || ''));
    if (!mobile || seenPhones.has(mobile)) continue;
    seenPhones.add(mobile);
    validRecipients.push({ ...r, normalizedPhone: mobile });
  }
  if (!validRecipients.length) {
    throw new Error('حداقل یک شماره موبایل معتبر (09...) برای ارسال پیام انتخاب کنید.');
  }

  // Enforce safe anti-spam floor/ceiling caps
  const minDelayMs = parseClampedInt(params.minDelayMs, 18_000, 18_000, 300_000);
  const maxDelayMs = Math.max(minDelayMs, parseClampedInt(params.maxDelayMs, 35_000, 18_000, 360_000));
  const batchSize = parseClampedInt(params.batchSize, 15, 3, 50);
  const batchPauseMs = parseClampedInt(params.batchPauseMs, 90_000, 30_000, 900_000);
  const dailyLimit = parseClampedInt(params.dailyLimit, 80, 1, 80);
  const approvedFlag = params.firstMessageApproved === true ? 1 : 0;

  const now = new Date().toISOString();
  let campaignId = 0;
  let blacklistedCount = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    const info = db
      .prepare(
        `INSERT INTO outreach_campaigns
         (name, platform, template_body, status, total_count, min_delay_ms, max_delay_ms, batch_size, batch_pause_ms, daily_limit, last_message, created_at, updated_at)
         VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        name,
        platform,
        templateBody,
        validRecipients.length,
        minDelayMs,
        maxDelayMs,
        batchSize,
        batchPauseMs,
        dailyLimit,
        approvedFlag ? 'آمادهٔ شروع ارسال (تأییدشده توسط کاربر)' : 'در انتظار تأیید انسانی پیام اول قبل از ارسال',
        now,
        now,
      );

    campaignId = Number(info.lastInsertRowid);
    const insertItem = db.prepare(
      `INSERT INTO outreach_items
       (campaign_id, lead_id, phone, title, city, category, source, rendered_text, status, error_message, approved_by_human, approved_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    for (const recipient of validRecipients) {
      const rendered = renderOutreachMessage(templateBody, {
        title: recipient.title,
        city: recipient.city,
        category: recipient.category,
        phone: recipient.normalizedPhone,
        source: recipient.source,
      });
      const blacklisted = isPhoneBlacklisted(recipient.normalizedPhone);
      if (blacklisted) blacklistedCount++;
      insertItem.run(
        campaignId,
        recipient.leadId ?? null,
        recipient.normalizedPhone,
        (recipient.title || '').slice(0, 180),
        (recipient.city || '').slice(0, 80),
        (recipient.category || '').slice(0, 80),
        (recipient.source || '').slice(0, 60),
        rendered,
        blacklisted ? 'skipped' : 'pending',
        blacklisted ? 'در لیست سیاه / لغو اشتراک' : '',
        approvedFlag,
        approvedFlag ? now : null,
        now,
      );
    }
    if (blacklistedCount > 0) {
      db.prepare('UPDATE outreach_campaigns SET skipped_count = ? WHERE id = ?').run(blacklistedCount, campaignId);
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw error;
  }

  return { ...getOutreachCampaign(campaignId)!, blacklistedCount };
}

export function refreshCampaignCounters(campaignId: number): void {
  const counts = db
    .prepare(
      `SELECT
        SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent_count,
        SUM(CASE WHEN status IN ('failed') THEN 1 ELSE 0 END) AS failed_count,
        SUM(CASE WHEN status IN ('not_registered', 'skipped') THEN 1 ELSE 0 END) AS skipped_count
       FROM outreach_items WHERE campaign_id = ?`,
    )
    .get(campaignId) as { sent_count: number | null; failed_count: number | null; skipped_count: number | null };

  db.prepare(
    'UPDATE outreach_campaigns SET sent_count = ?, failed_count = ?, skipped_count = ?, updated_at = ? WHERE id = ?',
  ).run(
    Number(counts.sent_count ?? 0),
    Number(counts.failed_count ?? 0),
    Number(counts.skipped_count ?? 0),
    new Date().toISOString(),
    campaignId,
  );
}

export function updateCampaignState(
  campaignId: number,
  patch: Partial<Pick<OutreachCampaign, 'status' | 'lastMessage' | 'finishedAt'>>,
): void {
  const current = db.prepare('SELECT status, last_message, finished_at FROM outreach_campaigns WHERE id = ?').get(campaignId) as
    | { status: string; last_message: string; finished_at: string | null }
    | undefined;
  if (!current) return;
  db.prepare('UPDATE outreach_campaigns SET status = ?, last_message = ?, finished_at = ?, updated_at = ? WHERE id = ?').run(
    patch.status ?? current.status,
    patch.lastMessage ?? current.last_message,
    patch.finishedAt !== undefined ? patch.finishedAt : current.finished_at,
    new Date().toISOString(),
    campaignId,
  );
}

export function updateOutreachItemState(
  itemId: number,
  status: OutreachItem['status'],
  errorMessage = '',
  sentAt: string | null = null,
): void {
  db.prepare('UPDATE outreach_items SET status = ?, error_message = ?, sent_at = ? WHERE id = ?').run(
    status,
    errorMessage,
    sentAt,
    itemId,
  );
}

export function countSentTodayForPlatform(platform: MessengerPlatform): number {
  const validPlatform = assertValidPlatform(platform);
  const dayStartUtc = tehranDayStartUtcIso();
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM outreach_items i
       JOIN outreach_campaigns c ON c.id = i.campaign_id
       WHERE c.platform = ? AND i.status = 'sent' AND i.sent_at >= ?`,
    )
    .get(validPlatform, dayStartUtc) as { n: number };
  return Number(row.n ?? 0);
}

export function syncOutreachToLeadCrm(item: OutreachItem, platformLabel: string): void {
  const stamp = new Date().toLocaleDateString('fa-IR');
  const noteLine = `[${platformLabel} · پیام ارسال شد (${stamp})]`;
  try {
    const existing = item.leadId
      ? (db.prepare('SELECT id, note, status FROM leads WHERE id = ?').get(item.leadId) as { id: number; note: string; status: string } | undefined)
      : (db.prepare('SELECT id, note, status FROM leads WHERE phone = ?').get(item.phone) as { id: number; note: string; status: string } | undefined);

    if (existing) {
      const mergedNote = existing.note ? `${existing.note}\n${noteLine}` : noteLine;
      const clippedNote = mergedNote.length > 2000 ? mergedNote.slice(mergedNote.length - 2000) : mergedNote;
      const nextStatus = existing.status === 'new' || existing.status === 'qualified' ? 'contacted' : existing.status;
      db.prepare('UPDATE leads SET status = ?, note = ? WHERE id = ?').run(nextStatus, clippedNote, existing.id);
    }
  } catch { /* ignore non-critical CRM sync failures */ }
}

export function outreachSummaryStats() {
  const totals = db
    .prepare(
      `SELECT
        COUNT(*) AS campaigns,
        COALESCE(SUM(sent_count), 0) AS sent,
        COALESCE(SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END), 0) AS active
       FROM outreach_campaigns`,
    )
    .get() as { campaigns: number; sent: number; active: number };
  return {
    campaigns: Number(totals.campaigns ?? 0),
    sent: Number(totals.sent ?? 0),
    active: Number(totals.active ?? 0),
  };
}
