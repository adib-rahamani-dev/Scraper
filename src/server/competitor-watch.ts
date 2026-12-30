import type { Express } from 'express';
import { db } from './db.js';
import { validatePublicUrl } from './policy.js';

export function ensureCompetitorSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS competitor_watchlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'public',
      url TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '',
      last_price TEXT NOT NULL DEFAULT '',
      last_offer_summary TEXT NOT NULL DEFAULT '',
      last_checked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS competitor_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      watchlist_id INTEGER REFERENCES competitor_watchlist(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('price_change', 'offer_change', 'new_competitor')),
      previous_value TEXT NOT NULL DEFAULT '',
      new_value TEXT NOT NULL DEFAULT '',
      summary_fa TEXT NOT NULL,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_competitor_alerts_ack ON competitor_alerts(acknowledged, id DESC);
  `);
}

export function buildWeeklyMarketBrief() {
  ensureCompetitorSchema();
  const sinceIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const watchedCount = Number((db.prepare('SELECT COUNT(*) AS n FROM competitor_watchlist').get() as { n: number }).n);
  const alertsCount = Number((db.prepare('SELECT COUNT(*) AS n FROM competitor_alerts WHERE created_at >= ?').get(sinceIso) as { n: number }).n);
  const priceChanges = Number((db.prepare("SELECT COUNT(*) AS n FROM competitor_alerts WHERE kind = 'price_change' AND created_at >= ?").get(sinceIso) as { n: number }).n);
  const offerChanges = Number((db.prepare("SELECT COUNT(*) AS n FROM competitor_alerts WHERE kind = 'offer_change' AND created_at >= ?").get(sinceIso) as { n: number }).n);
  const newListingsByCity = db.prepare(`
    SELECT city, COUNT(*) AS count
    FROM leads
    WHERE is_demo = 0 AND discovered_at >= ?
    GROUP BY city
    ORDER BY count DESC
    LIMIT 5
  `).all(sinceIso) as unknown as Array<{ city: string; count: number }>;

  const highlights: string[] = [];
  if (watchedCount === 0) {
    highlights.push('هنوز رقیبی به فهرست رصد اضافه نشده است.');
  } else {
    highlights.push(`${watchedCount} رقیب انتخاب‌شده تحت پایش عمومی با رعایت کامل سقف درخواست‌ها هستند.`);
  }
  if (priceChanges > 0) highlights.push(`${priceChanges} تغییر قیمت در ۷ روز اخیر ثبت شد.`);
  if (offerChanges > 0) highlights.push(`${offerChanges} تغییر پیشنهاد یا عنوان در ۷ روز اخیر ثبت شد.`);
  if (newListingsByCity[0]) {
    highlights.push(`بیشترین فعالیت بازار این هفته در «${newListingsByCity[0].city || 'نامشخص'}» با ${newListingsByCity[0].count} مورد تازه بوده است.`);
  }

  return {
    generatedAt: new Date().toISOString(),
    periodDays: 7,
    watchedCount,
    alertsCount,
    priceChanges,
    offerChanges,
    newListingsByCity,
    highlightsFa: highlights,
  };
}

export function installCompetitorWatchRoutes(app: Express): void {
  ensureCompetitorSchema();

  app.get('/api/competitors/watchlist', (_req, res) => {
    const items = db.prepare('SELECT * FROM competitor_watchlist ORDER BY id DESC').all();
    res.json({ items });
  });

  app.post('/api/competitors/watchlist', (req, res) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const name = String(b.name ?? '').trim().slice(0, 120);
      const rawUrl = String(b.url ?? '').trim();
      if (name.length < 2) return res.status(400).json({ error: 'نام رقیب حداقل ۲ نویسه باشد.' });
      const safeUrl = validatePublicUrl(rawUrl).toString();
      const now = new Date().toISOString();
      const info = db.prepare(`
        INSERT INTO competitor_watchlist (name, source, url, city, category, last_price, last_offer_summary, last_checked_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        name,
        String(b.source ?? 'public').trim().slice(0, 40),
        safeUrl,
        String(b.city ?? '').trim().slice(0, 80),
        String(b.category ?? '').trim().slice(0, 80),
        String(b.price ?? '').trim().slice(0, 80),
        String(b.offerSummary ?? '').trim().slice(0, 260),
        now,
        now,
      );
      res.status(201).json({ ok: true, id: Number(info.lastInsertRowid), url: safeUrl });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ثبت رقیب ناموفق بود.' });
    }
  });

  app.delete('/api/competitors/watchlist/:id', (req, res) => {
    db.prepare('DELETE FROM competitor_watchlist WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  app.post('/api/competitors/watchlist/:id/snapshot', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM competitor_watchlist WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) return res.status(404).json({ error: 'آیتم رصد یافت نشد.' });

    const b = (req.body ?? {}) as { price?: string; offerSummary?: string };
    const nextPrice = String(b.price ?? existing.last_price ?? '').trim().slice(0, 80);
    const nextOffer = String(b.offerSummary ?? existing.last_offer_summary ?? '').trim().slice(0, 260);
    const prevPrice = String(existing.last_price ?? '');
    const prevOffer = String(existing.last_offer_summary ?? '');
    const now = new Date().toISOString();
    const createdAlerts: string[] = [];

    if (prevPrice && nextPrice && prevPrice !== nextPrice) {
      const summary = `تغییر قیمت «${existing.name}»: از ${prevPrice} به ${nextPrice}`;
      db.prepare('INSERT INTO competitor_alerts (watchlist_id, kind, previous_value, new_value, summary_fa, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        id, 'price_change', prevPrice, nextPrice, summary, now,
      );
      createdAlerts.push('price_change');
    }
    if (prevOffer && nextOffer && prevOffer !== nextOffer) {
      const summary = `تغییر پیشنهاد/آگهی «${existing.name}»: ${nextOffer}`;
      db.prepare('INSERT INTO competitor_alerts (watchlist_id, kind, previous_value, new_value, summary_fa, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        id, 'offer_change', prevOffer, nextOffer, summary, now,
      );
      createdAlerts.push('offer_change');
    }

    db.prepare('UPDATE competitor_watchlist SET last_price = ?, last_offer_summary = ?, last_checked_at = ? WHERE id = ?').run(
      nextPrice, nextOffer, now, id,
    );
    res.json({ ok: true, alertsCreated: createdAlerts });
  });

  app.get('/api/competitors/alerts', (_req, res) => {
    const alerts = db.prepare('SELECT * FROM competitor_alerts ORDER BY acknowledged ASC, id DESC LIMIT 100').all();
    res.json({ alerts });
  });

  app.post('/api/competitors/alerts/:id/ack', (req, res) => {
    db.prepare('UPDATE competitor_alerts SET acknowledged = 1 WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  app.get('/api/competitors/detect-new', (req, res) => {
    const city = String(req.query.city ?? '').trim();
    const category = String(req.query.category ?? '').trim();
    const sinceIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const watchedUrls = new Set(
      (db.prepare('SELECT url FROM competitor_watchlist').all() as unknown as Array<{ url: string }>).map((w) => w.url),
    );
    const rows = db.prepare(`
      SELECT id, title, city, category, source, url, discovered_at
      FROM leads
      WHERE is_demo = 0 AND discovered_at >= ?
      ORDER BY discovered_at DESC
      LIMIT 200
    `).all(sinceIso) as unknown as Array<{ id: number; title: string; city: string; category: string; source: string; url: string; discovered_at: string }>;

    const candidates = rows.filter((r) => {
      if (watchedUrls.has(r.url)) return false;
      if (city && !r.city.toLowerCase().includes(city.toLowerCase())) return false;
      if (category && !r.category.toLowerCase().includes(category.toLowerCase())) return false;
      return true;
    });
    res.json({ count: candidates.length, candidates: candidates.slice(0, 30) });
  });

  app.get('/api/competitors/weekly-brief', (_req, res) => {
    res.json(buildWeeklyMarketBrief());
  });
}
