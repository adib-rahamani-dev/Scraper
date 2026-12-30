import type { Express } from 'express';
import { db, listLeads } from './db.js';
import { enrichBusinessLeads } from './business-intake.js';

export interface IranNichePreset {
  id: string;
  labelFa: string;
  category: string;
  keywords: string[];
  recommendedSources: string[];
}

export const IRAN_NICHE_PRESETS: IranNichePreset[] = [
  { id: 'real-estate', labelFa: 'املاک و سازندگان', category: 'املاک', keywords: ['املاک', 'مشاور املاک', 'ساختمان', 'آپارتمان'], recommendedSources: ['divar', 'sheypoor', 'neshan', 'balad'] },
  { id: 'clinic', labelFa: 'کلینیک و دندانپزشکی', category: 'پزشکی و سلامت', keywords: ['کلینیک', 'دندانپزشکی', 'درمانگاه', 'مطب'], recommendedSources: ['google-maps', 'neshan', 'balad', 'avval'] },
  { id: 'cafe-restaurant', labelFa: 'کافه و رستوران', category: 'خوراک و کافه', keywords: ['کافه', 'کافی‌شاپ', 'رستوران', 'فست‌فود'], recommendedSources: ['google-maps', 'neshan', 'balad'] },
  { id: 'beauty', labelFa: 'سالن زیبایی و مراقبت', category: 'زیبایی', keywords: ['سالن زیبایی', 'آرایشگاه', 'مراقبت پوست'], recommendedSources: ['google-maps', 'neshan', 'balad', 'divar'] },
  { id: 'auto', labelFa: 'تعمیرگاه و خدمات خودرو', category: 'خودرو', keywords: ['تعمیرگاه', 'لوازم یدکی', 'نمایشگاه خودرو'], recommendedSources: ['divar', 'sheypoor', 'balad', 'avval'] },
  { id: 'construction', labelFa: 'مصالح و پیمانکاری', category: 'ساخت‌وساز', keywords: ['مصالح', 'کابینت', 'پیمانکاری', 'دکوراسیون'], recommendedSources: ['iran-tejarat', 'avval', 'divar'] },
  { id: 'industrial-b2b', labelFa: 'تجهیزات صنعتی و B2B', category: 'صنعت', keywords: ['صنعتی', 'تولیدی', 'بازرگانی', 'عمده‌فروشی'], recommendedSources: ['iran-tejarat', 'avval', 'niyazban'] },
  { id: 'retail-home', labelFa: 'لوازم خانگی و دکور', category: 'فروشگاه', keywords: ['لوازم خانگی', 'مبلمان', 'فروشگاه'], recommendedSources: ['divar', 'avval', 'google-maps'] },
  { id: 'education', labelFa: 'آموزشگاه‌ها', category: 'آموزش', keywords: ['آموزشگاه', 'زبان', 'موسسه آموزشی'], recommendedSources: ['avval', 'google-maps', 'neshan'] },
  { id: 'digital', labelFa: 'خدمات دیجیتال و آژانس‌ها', category: 'فناوری', keywords: ['طراحی سایت', 'دیجیتال مارکتینگ', 'نرم‌افزار'], recommendedSources: ['google-maps', 'avval', 'iran-tejarat'] },
];

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function ensureTargetingSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS saved_searches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      keywords TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'all',
      interval_hours INTEGER NOT NULL DEFAULT 24,
      last_checked_at TEXT,
      last_seen_count INTEGER NOT NULL DEFAULT 0,
      new_leads_alert INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS lead_exclusions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pattern TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL DEFAULT 'irrelevant',
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);
}

export function isExcludedByList(
  lead: { title?: string; phone?: string },
  exclusions: Array<{ pattern: string; kind: string }>,
): { excluded: boolean; kind?: string; pattern?: string } {
  const phoneDigits = String(lead.phone ?? '').replace(/\D/g, '');
  const titleLower = String(lead.title ?? '').toLowerCase();
  for (const ex of exclusions) {
    const pat = ex.pattern.trim().toLowerCase();
    if (!pat) continue;
    const patDigits = pat.replace(/\D/g, '');
    if (patDigits.length >= 8 && phoneDigits.includes(patDigits)) {
      return { excluded: true, kind: ex.kind, pattern: ex.pattern };
    }
    if (pat.length >= 2 && titleLower.includes(pat)) {
      return { excluded: true, kind: ex.kind, pattern: ex.pattern };
    }
  }
  return { excluded: false };
}

export function installTargetingRoutes(app: Express): void {
  ensureTargetingSchema();

  app.get('/api/targeting/presets', (_req, res) => {
    res.json({ presets: IRAN_NICHE_PRESETS });
  });

  app.get('/api/targeting/saved-searches', (_req, res) => {
    const rows = db.prepare('SELECT * FROM saved_searches ORDER BY new_leads_alert DESC, id DESC').all();
    res.json({ searches: rows });
  });

  app.post('/api/targeting/saved-searches', (req, res) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const name = String(b.name ?? '').trim().slice(0, 100);
    if (!name) return res.status(400).json({ error: 'نام جستجوی ذخیره‌شده الزامی است.' });
    // Enforce safe minimum re-check interval >= 6 hours to respect rate limits.
    const intervalHours = Math.max(6, Math.min(168, Math.trunc(Number(b.intervalHours) || 24)));
    const info = db.prepare(`
      INSERT INTO saved_searches (name, city, category, keywords, source, interval_hours, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      name,
      String(b.city ?? '').trim().slice(0, 80),
      String(b.category ?? '').trim().slice(0, 80),
      String(b.keywords ?? '').trim().slice(0, 200),
      String(b.source ?? 'all').trim().slice(0, 40),
      intervalHours,
      new Date().toISOString(),
    );
    res.status(201).json({ ok: true, id: Number(info.lastInsertRowid), intervalHours });
  });

  app.delete('/api/targeting/saved-searches/:id', (req, res) => {
    db.prepare('DELETE FROM saved_searches WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  app.post('/api/targeting/saved-searches/:id/check', (req, res) => {
    const id = Number(req.params.id);
    const search = db.prepare('SELECT * FROM saved_searches WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!search) return res.status(404).json({ error: 'جستجوی ذخیره‌شده یافت نشد.' });

    const exclusions = db.prepare('SELECT pattern, kind FROM lead_exclusions').all() as unknown as Array<{ pattern: string; kind: string }>;
    const leads = listLeads({ excludeDemo: true, limit: 10000 });
    const city = String(search.city ?? '').toLowerCase();
    const category = String(search.category ?? '').toLowerCase();
    const source = String(search.source ?? 'all');
    const kws = String(search.keywords ?? '').split(',').map((k) => k.trim().toLowerCase()).filter(Boolean);

    const matched = leads.filter((l) => {
      if (isExcludedByList(l, exclusions).excluded) return false;
      if (city && !l.city.toLowerCase().includes(city)) return false;
      if (category && !l.category.toLowerCase().includes(category)) return false;
      if (source !== 'all' && l.source !== source) return false;
      if (kws.length && !kws.some((k) => `${l.title} ${l.category}`.toLowerCase().includes(k))) return false;
      return true;
    });

    const prevCount = Number(search.last_seen_count ?? 0);
    const newLeadsCount = Math.max(0, matched.length - prevCount);
    const now = new Date().toISOString();
    db.prepare('UPDATE saved_searches SET last_checked_at = ?, last_seen_count = ?, new_leads_alert = ? WHERE id = ?').run(
      now,
      matched.length,
      newLeadsCount,
      id,
    );
    res.json({ ok: true, matchedCount: matched.length, newLeadsAlert: newLeadsCount, checkedAt: now });
  });

  app.get('/api/targeting/exclusions', (_req, res) => {
    const rows = db.prepare('SELECT * FROM lead_exclusions ORDER BY id DESC').all();
    res.json({ exclusions: rows });
  });

  app.post('/api/targeting/exclusions', (req, res) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const pattern = String(b.pattern ?? '').trim().slice(0, 120);
    if (pattern.length < 2) return res.status(400).json({ error: 'عبارت یا شماره استثنا حداقل ۲ نویسه باشد.' });
    const kind = ['customer', 'competitor', 'irrelevant'].includes(String(b.kind ?? '')) ? String(b.kind) : 'irrelevant';
    const reason = String(b.reason ?? '').trim().slice(0, 200);
    db.prepare('INSERT OR IGNORE INTO lead_exclusions (pattern, kind, reason, created_at) VALUES (?, ?, ?, ?)').run(
      pattern,
      kind,
      reason,
      new Date().toISOString(),
    );
    res.status(201).json({ ok: true, pattern, kind });
  });

  app.delete('/api/targeting/exclusions/:id', (req, res) => {
    db.prepare('DELETE FROM lead_exclusions WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  app.get('/api/targeting/map-leads', (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const radiusKm = Math.max(0.5, Math.min(200, Number(req.query.radiusKm) || 10));
    const enriched = enrichBusinessLeads(db, listLeads({ excludeDemo: true, limit: 5000 }));
    const points = enriched
      .map((lead) => {
        const raw = String(lead.coordinates ?? '').trim();
        const match = raw.match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
        if (!match) return null;
        const pLat = Number(match[1]);
        const pLng = Number(match[2]);
        if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) return null;
        const distanceKm = Number.isFinite(lat) && Number.isFinite(lng)
          ? Math.round(haversineKm(lat, lng, pLat, pLng) * 100) / 100
          : null;
        if (distanceKm !== null && distanceKm > radiusKm) return null;
        return {
          id: lead.id,
          title: lead.title,
          city: lead.city,
          category: lead.category,
          source: lead.source,
          lat: pLat,
          lng: pLng,
          distanceKm,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    res.json({ count: points.length, radiusKm, points });
  });
}
