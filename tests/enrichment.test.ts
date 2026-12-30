import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-enrich-'));
process.env.DATABASE_PATH = join(tempDir, 'enrich.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('public data enrichment with provenance (Item 15)', () => {
  it('normalizes Iranian addresses, detects districts, and only flags publicly visible messengers', async () => {
    const { detectDistrict, detectPublicMessengerFlags, normalizeIranAddress } = await import('../src/server/enrichment.js');
    expect(normalizeIranAddress('تهران، خ. وليعصر، پلاک ۱۲')).toBe('تهران، خیابان ولیعصر، پلاک 12');
    expect(detectDistrict('تهران، محله ونک، خیابان ملاصدرا')).toBe('ونک');
    const flags = detectPublicMessengerFlags('https://instagram.com/shop https://t.me/shop', 'https://example.com');
    expect(flags.instagramVisible).toBe(true);
    expect(flags.telegramVisible).toBe(true);
    expect(flags.whatsappVisible).toBe(false);
    expect(flags.eitaaVisible).toBe(false);
  });

  it('stores every enriched field with explicit source and observedAt without inventing missing fields', async () => {
    const { db, createProject, createRun, insertLead } = await import('../src/server/db.js');
    const { installEnrichmentRoutes } = await import('../src/server/enrichment.js');

    const p = createProject({ name: 'تست غنی‌سازی', targetUrl: 'https://iran-tejarat.com', source: 'iran-tejarat', city: 'تهران', keywords: [], maxPages: 5, delayMs: 15000 });
    const r = createRun(p.id);
    insertLead({ projectId: p.id, runId: r.id, source: 'google-maps', title: 'کافه تست', phone: '02100007788', city: 'تهران', category: 'کافه', url: 'https://a.test', score: 80, isBusiness: true });
    const leadId = Number((db.prepare('SELECT id FROM leads LIMIT 1').get() as { id: number }).id);

    const app = express();
    app.use(express.json());
    installEnrichmentRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const res = await fetch(`${base}/api/leads/${leadId}/enrichment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          source: 'google-maps',
          website: 'https://example.com',
          openingHours: '9-22',
          photosCount: 14,
          address: 'تهران، محله سعادت‌آباد، بلوار سرو',
          socialLinks: 'https://wa.me/989000007788',
        }),
      });
      expect(res.status).toBe(201);
      const data = (await res.json()) as { fields: Record<string, { value: unknown; source: string; observedAt: string }> };
      expect(data.fields.website?.source).toBe('google-maps');
      expect(data.fields.photosCount?.value).toBe(14);
      expect(data.fields.district?.value).toBe('سعادت‌آباد');
      expect(data.fields.whatsappVisible?.value).toBe(true);
      expect(data.fields.telegramVisible).toBeUndefined();
      expect(data.fields.website?.observedAt).toBeTruthy();

      await fetch(`${base}/api/leads/enrichment/normalize-all`, { method: 'POST' });
      const getRes = await fetch(`${base}/api/leads/${leadId}/enrichment`);
      const after = (await getRes.json()) as { fields: Record<string, { value: unknown }> };
      expect(after.fields.phoneType?.value).toBe('landline');
    } finally {
      server.close();
    }
  });
});
