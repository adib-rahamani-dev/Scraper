import type { DatabaseSync } from 'node:sqlite';
import type { Express } from 'express';
import { db, listLeads } from './db.js';
import type { Lead } from '../shared/types.js';

export interface DuplicateCandidate {
  primaryId: number;
  duplicateId: number;
  confidence: number;
  reasonsFa: string[];
  primary: Pick<Lead, 'id' | 'title' | 'phone' | 'city' | 'source' | 'status' | 'score'>;
  duplicate: Pick<Lead, 'id' | 'title' | 'phone' | 'city' | 'source' | 'status' | 'score'>;
}

const STOP_WORDS = /(?:^|\s)(شرکت|فروشگاه|مجموعه|گروه|دفتر|بازرگانی|خدمات|صنایع|کارگاه|کلینیک|شعبه)(?=\s|$)/g;

export function normalizeFuzzyText(raw: string | undefined): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\u200e\u200f]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(STOP_WORDS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function diceSimilarity(a: string, b: string): number {
  const na = normalizeFuzzyText(a);
  const nb = normalizeFuzzyText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.length < 2 || nb.length < 2) return 0;
  const bigramsA = new Map<string, number>();
  for (let i = 0; i < na.length - 1; i++) {
    const bg = na.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i < nb.length - 1; i++) {
    const bg = nb.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      bigramsA.set(bg, count - 1);
      matches++;
    }
  }
  return (2 * matches) / (na.length + nb.length - 2);
}

function phoneTail(phone: string | undefined): string {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export function ensureDedupSchema(conn: DatabaseSync = db): void {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS lead_merge_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      primary_lead_id INTEGER NOT NULL,
      merged_lead_ids TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      merged_at TEXT NOT NULL
    );
  `);
}

export function findDuplicatePairs(leads: Lead[]): DuplicateCandidate[] {
  const active = leads.filter((l) => !l.isDemo);
  const pairs: DuplicateCandidate[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < active.length; i++) {
    const a = active[i]!;
    const tailA = phoneTail(a.phone);
    for (let j = i + 1; j < active.length; j++) {
      const b = active[j]!;
      const tailB = phoneTail(b.phone);
      const reasons: string[] = [];
      let confidence = 0;

      if (tailA && tailB && tailA === tailB) {
        confidence = Math.max(confidence, 98);
        reasons.push('شماره تماس یکسان');
      }

      const nameSim = diceSimilarity(a.title, b.title);
      const sameCity = Boolean(a.city && b.city && normalizeFuzzyText(a.city) === normalizeFuzzyText(b.city));
      if (nameSim >= 0.78 && sameCity) {
        confidence = Math.max(confidence, Math.round(nameSim * 92));
        reasons.push(`شباهت زیاد نام (${Math.round(nameSim * 100)}٪) در شهر مشترک`);
      } else if (nameSim >= 0.88) {
        confidence = Math.max(confidence, Math.round(nameSim * 82));
        reasons.push(`شباهت بسیار زیاد نام (${Math.round(nameSim * 100)}٪)`);
      }

      const addrSim = a.address && b.address ? diceSimilarity(a.address, b.address) : 0;
      if (addrSim >= 0.76 && sameCity) {
        confidence = Math.max(confidence, Math.round(addrSim * 85));
        reasons.push(`نشانی بسیار مشابه (${Math.round(addrSim * 100)}٪)`);
      }

      if (confidence >= 68) {
        const [primary, duplicate] = a.score >= b.score ? [a, b] : [b, a];
        const key = `${primary.id}:${duplicate.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          pairs.push({
            primaryId: primary.id,
            duplicateId: duplicate.id,
            confidence,
            reasonsFa: reasons,
            primary: { id: primary.id, title: primary.title, phone: primary.phone, city: primary.city, source: primary.source, status: primary.status, score: primary.score },
            duplicate: { id: duplicate.id, title: duplicate.title, phone: duplicate.phone, city: duplicate.city, source: duplicate.source, status: duplicate.status, score: duplicate.score },
          });
        }
      }
    }
  }

  return pairs.sort((x, y) => y.confidence - x.confidence).slice(0, 200);
}

const STATUS_RANK: Record<string, number> = {
  contacted: 4,
  qualified: 3,
  new: 2,
  excluded: 1,
};

function tableExists(conn: DatabaseSync, name: string): boolean {
  return Boolean(conn.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

export function mergeLeadsInDatabase(
  conn: DatabaseSync,
  primaryId: number,
  duplicateIds: number[],
): { ok: true; primaryId: number; mergedIds: number[]; snapshotId: number } {
  ensureDedupSchema(conn);
  const uniqueDupIds = [...new Set(duplicateIds.filter((id) => Number.isInteger(id) && id > 0 && id !== primaryId))];
  if (!uniqueDupIds.length) throw new Error('حداقل یک سرنخ تکراری برای ادغام انتخاب کنید.');

  const primaryRow = conn.prepare('SELECT * FROM leads WHERE id = ?').get(primaryId) as Record<string, unknown> | undefined;
  if (!primaryRow) throw new Error('سرنخ اصلی یافت نشد.');

  const dupRows = uniqueDupIds
    .map((id) => conn.prepare('SELECT * FROM leads WHERE id = ?').get(id) as Record<string, unknown> | undefined)
    .filter((r): r is Record<string, unknown> => Boolean(r));
  if (!dupRows.length) throw new Error('سرنخ تکراری معتبری برای ادغام یافت نشد.');

  const now = new Date().toISOString();
  const snapshot = { primary: primaryRow, duplicates: dupRows, mergedAt: now };

  conn.exec('BEGIN IMMEDIATE;');
  try {
    let bestStatus = String(primaryRow.status ?? 'new');
    let bestScore = Number(primaryRow.score ?? 0);
    let city = String(primaryRow.city ?? '');
    let category = String(primaryRow.category ?? '');
    const noteParts: string[] = [];
    if (String(primaryRow.note ?? '').trim()) noteParts.push(String(primaryRow.note).trim());

    for (const d of dupRows) {
      const dStatus = String(d.status ?? 'new');
      if ((STATUS_RANK[dStatus] ?? 0) > (STATUS_RANK[bestStatus] ?? 0)) bestStatus = dStatus;
      bestScore = Math.max(bestScore, Number(d.score ?? 0));
      if (!city && String(d.city ?? '').trim()) city = String(d.city).trim();
      if (!category && String(d.category ?? '').trim()) category = String(d.category).trim();
      const dNote = String(d.note ?? '').trim();
      if (dNote) noteParts.push(`[ادغام از #${d.id}]: ${dNote}`);
    }
    const mergedNote = noteParts.join('\n').slice(0, 4000);

    conn.prepare('UPDATE leads SET status = ?, score = ?, city = ?, category = ?, note = ? WHERE id = ?').run(
      bestStatus,
      bestScore,
      city,
      category,
      mergedNote,
      primaryId,
    );

    const actualDupIds = dupRows.map((d) => Number(d.id));
    for (const dupId of actualDupIds) {
      if (tableExists(conn, 'outreach_items')) {
        conn.prepare('UPDATE outreach_items SET lead_id = ? WHERE lead_id = ?').run(primaryId, dupId);
      }
      if (tableExists(conn, 'lead_events')) {
        conn.prepare('UPDATE lead_events SET lead_id = ? WHERE lead_id = ?').run(primaryId, dupId);
      }
      if (tableExists(conn, 'lead_reminders')) {
        conn.prepare('UPDATE lead_reminders SET lead_id = ? WHERE lead_id = ?').run(primaryId, dupId);
      }
      if (tableExists(conn, 'lead_tags')) {
        conn.prepare('INSERT OR IGNORE INTO lead_tags (lead_id, tag) SELECT ?, tag FROM lead_tags WHERE lead_id = ?').run(primaryId, dupId);
        conn.prepare('DELETE FROM lead_tags WHERE lead_id = ?').run(dupId);
      }
    }

    const logRes = conn.prepare(
      'INSERT INTO lead_merge_log (primary_lead_id, merged_lead_ids, snapshot_json, merged_at) VALUES (?, ?, ?, ?)',
    ).run(primaryId, JSON.stringify(actualDupIds), JSON.stringify(snapshot), now);

    for (const dupId of actualDupIds) {
      conn.prepare('DELETE FROM leads WHERE id = ?').run(dupId);
    }

    conn.exec('COMMIT;');
    return { ok: true, primaryId, mergedIds: actualDupIds, snapshotId: Number(logRes.lastInsertRowid) };
  } catch (err) {
    conn.exec('ROLLBACK;');
    throw err;
  }
}

export function installDedupRoutes(app: Express): void {
  ensureDedupSchema(db);

  app.get('/api/leads/duplicates', (_req, res) => {
    const leads = listLeads({ excludeDemo: true, limit: 2000 });
    const pairs = findDuplicatePairs(leads);
    res.json({ count: pairs.length, pairs });
  });

  app.get('/api/leads/duplicate-risk', (req, res) => {
    const phone = String(req.query.phone ?? '');
    const title = String(req.query.title ?? '');
    const tail = phoneTail(phone);
    const leads = listLeads({ excludeDemo: true, limit: 5000 });
    const matches = leads.filter((l) => {
      if (tail && phoneTail(l.phone) === tail) return true;
      if (title && diceSimilarity(l.title, title) >= 0.85) return true;
      return false;
    });
    res.json({
      hasRisk: matches.length > 0,
      matchCount: matches.length,
      warningFa: matches.length
        ? `هشدار تکراری: ${matches.length} سرنخ مشابه در بانک وجود دارد. قبل از ارسال پیام بررسی کنید.`
        : '',
      matches: matches.slice(0, 5).map((m) => ({ id: m.id, title: m.title, phoneMasked: m.phoneMasked, status: m.status, source: m.source })),
    });
  });

  app.post('/api/leads/merge', (req, res) => {
    try {
      const body = (req.body ?? {}) as { primaryId?: unknown; duplicateIds?: unknown };
      const primaryId = Number(body.primaryId);
      const duplicateIds = Array.isArray(body.duplicateIds) ? body.duplicateIds.map(Number) : [];
      const result = mergeLeadsInDatabase(db, primaryId, duplicateIds);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ادغام سرنخ‌ها انجام نشد.' });
    }
  });

  app.get('/api/leads/merge-history', (_req, res) => {
    ensureDedupSchema(db);
    const rows = db.prepare('SELECT id, primary_lead_id, merged_lead_ids, merged_at FROM lead_merge_log ORDER BY id DESC LIMIT 100').all() as unknown as Array<{
      id: number;
      primary_lead_id: number;
      merged_lead_ids: string;
      merged_at: string;
    }>;
    res.json({
      history: rows.map((r) => ({
        id: r.id,
        primaryLeadId: r.primary_lead_id,
        mergedLeadIds: JSON.parse(r.merged_lead_ids),
        mergedAt: r.merged_at,
      })),
    });
  });
}
