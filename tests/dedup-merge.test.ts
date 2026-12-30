import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Lead } from '../src/shared/types.js';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-dedup-'));
process.env.DATABASE_PATH = join(tempDir, 'dedup.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('smart dedup & atomic merge (Item 10)', () => {
  it('computes fuzzy Persian similarity ignoring stop words and Arabic/Persian char variants', async () => {
    const { diceSimilarity } = await import('../src/server/dedup-merge.js');
    expect(diceSimilarity('شرکت پارس تجهیز', 'فروشگاه پارس تجهيز')).toBe(1);
    expect(diceSimilarity('کافه رویا تهران', 'کافه رویای تهران')).toBeGreaterThan(0.8);
    expect(diceSimilarity('دندانپزشکی امید', 'فروشگاه لاستیک')).toBeLessThan(0.3);
  });

  it('finds fuzzy duplicate clusters with Persian reasons', async () => {
    const { findDuplicatePairs } = await import('../src/server/dedup-merge.js');
    const base: Lead = {
      id: 1, projectId: 1, source: 'divar', title: 'شرکت پارس تجهیز', phone: '09000001001',
      phoneMasked: '0900***1001', city: 'تهران', category: 'صنعت', url: 'https://a.test', score: 70, status: 'new', isBusiness: true, discoveredAt: new Date().toISOString(),
    };
    const similar: Lead = {
      ...base, id: 2, source: 'google-maps', title: 'فروشگاه پارس تجهيز', phone: '09000001002', score: 90,
    };
    const unrelated: Lead = {
      ...base, id: 3, title: 'رستوران بهار', city: 'شیراز', phone: '09000001003',
    };
    const pairs = findDuplicatePairs([base, similar, unrelated]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.primaryId).toBe(2);
    expect(pairs[0]?.duplicateId).toBe(1);
    expect(pairs[0]?.reasonsFa[0]).toContain('شباهت');
  });

  it('merges duplicates atomically preserving outreach items, notes, status, and snapshot', async () => {
    const { db, createProject, createRun, insertLead } = await import('../src/server/db.js');
    const { ensureOutreachSchema } = await import('../src/server/outreach-db.js');
    const { mergeLeadsInDatabase } = await import('../src/server/dedup-merge.js');
    ensureOutreachSchema();

    const p = createProject({ name: 'تست ادغام', targetUrl: 'https://iran-tejarat.com', source: 'iran-tejarat', city: 'تهران', keywords: [], maxPages: 5, delayMs: 15000 });
    const r = createRun(p.id);
    insertLead({ projectId: p.id, runId: r.id, source: 'divar', title: 'شرکت الف', phone: '09000002001', city: '', category: '', url: 'https://a.test', score: 50, isBusiness: true });
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'فروشگاه الف', phone: '09000002002', city: 'تهران', category: 'خدمات', url: 'https://b.test', score: 80, isBusiness: true });

    const rows = db.prepare('SELECT id FROM leads ORDER BY id').all() as Array<{ id: number }>;
    const [id1, id2] = rows.map((x) => Number(x.id));
    db.prepare('UPDATE leads SET status = ?, note = ? WHERE id = ?').run('contacted', 'یادداشت اول', id1!);
    db.prepare('UPDATE leads SET note = ? WHERE id = ?').run('یادداشت دوم', id2!);
    db.prepare('INSERT INTO outreach_campaigns (name, platform, template_body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run('کمپین', 'whatsapp', 'سلام', new Date().toISOString(), new Date().toISOString());
    const campId = Number((db.prepare('SELECT id FROM outreach_campaigns LIMIT 1').get() as { id: number }).id);
    db.prepare('INSERT INTO outreach_items (campaign_id, lead_id, phone, rendered_text, created_at) VALUES (?, ?, ?, ?, ?)').run(campId, id2!, '09000002002', 'سلام تست', new Date().toISOString());

    const result = mergeLeadsInDatabase(db, id1!, [id2!]);
    expect(result.ok).toBe(true);
    expect(result.mergedIds).toEqual([id2!]);

    const survivor = db.prepare('SELECT * FROM leads WHERE id = ?').get(id1!) as Record<string, unknown>;
    expect(survivor.status).toBe('contacted');
    expect(survivor.score).toBe(80);
    expect(survivor.city).toBe('تهران');
    expect(String(survivor.note)).toContain('یادداشت اول');
    expect(String(survivor.note)).toContain('یادداشت دوم');

    const outreach = db.prepare('SELECT lead_id FROM outreach_items LIMIT 1').get() as { lead_id: number };
    expect(outreach.lead_id).toBe(id1);

    const logCount = Number((db.prepare('SELECT COUNT(*) as n FROM lead_merge_log').get() as { n: number }).n);
    expect(logCount).toBe(1);
  });
});
