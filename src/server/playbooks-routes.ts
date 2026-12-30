import type { Express } from 'express';
import { db } from './db.js';

export interface PlaybookPack {
  schema: 'lead-radar-playbook-v1';
  id: string;
  version: string;
  name: string;
  industry: string;
  descriptionFa: string;
  steps: Array<{
    step: number;
    delayDays: number;
    channel: string;
    script: string;
  }>;
  followUpTipFa: string;
}

export const BUILTIN_PLAYBOOKS: PlaybookPack[] = [
  {
    schema: 'lead-radar-playbook-v1',
    id: 'real-estate-v1',
    version: '1.0.0',
    name: 'پلی‌بوک جذب دفتر املاک',
    industry: 'real_estate',
    descriptionFa: '۳ قدم محترمانه برای معرفی همکاری به دفاتر املاک و سازندگان.',
    steps: [
      { step: 1, delayDays: 0, channel: 'whatsapp', script: 'سلام، آگهی «{{title}}» در {{city}} را دیدم. نمونه همکاری با دفاتر املاک را بفرستم؟ (لغو: ۰)' },
      { step: 2, delayDays: 3, channel: 'whatsapp', script: 'درود مجدد، اگر برای فایل‌های {{city}} نیاز به مشتری هدفمند داشتید، خوشحال می‌شوم کوتاه توضیح دهم. (لغو: ۰)' },
      { step: 3, delayDays: 7, channel: 'call', script: 'تماس کوتاه ۲ دقیقه‌ای فقط برای تأیید زمان مناسب جلسه معرفی.' },
    ],
    followUpTipFa: 'بهترین ساعت تماس با دفاتر املاک معمولاً ۱۰:۳۰ تا ۱۲:۳۰ صبح و ۱۷:۰۰ تا ۱۹:۰۰ است.',
  },
  {
    schema: 'lead-radar-playbook-v1',
    id: 'clinic-v1',
    version: '1.0.0',
    name: 'پلی‌بوک همکاری کلینیک و دندانپزشکی',
    industry: 'clinic',
    descriptionFa: 'الگوی حرفه‌ای برای ارائه خدمات دیجیتال و جذب مراجع به کلینیک‌ها.',
    steps: [
      { step: 1, delayDays: 0, channel: 'whatsapp', script: 'سلام و احترام، صفحه عمومی «{{title}}» در {{city}} را بررسی کردم. گزارش کوتاه فرصت‌های جذب مراجع را ارسال کنم؟ (لغو: ۰)' },
      { step: 2, delayDays: 4, channel: 'whatsapp', script: 'وقت بخیر، اگر مایل هستید نسخه خلاصهٔ ۱ صفحه‌ای پیشنهاد را تقدیم کنم. (لغو: ۰)' },
    ],
    followUpTipFa: 'همیشه نام دقیق کلینیک و محله را در پیام اول ذکر کنید تا نرخ پاسخ بالاتر برود.',
  },
  {
    schema: 'lead-radar-playbook-v1',
    id: 'b2b-v1',
    version: '1.0.0',
    name: 'پلی‌بوک فروش سازمانی B2B',
    industry: 'b2b',
    descriptionFa: 'دنبالهٔ رسمی با تمرکز بر معرفی ارزش و استعلام نیاز واحد خرید.',
    steps: [
      { step: 1, delayDays: 0, channel: 'whatsapp', script: 'سلام و احترام، مجموعه «{{title}}» را در ایران‌تجارت/کتاب اول دیدم. فایل معرفی کوتاه همکاری B2B تقدیم شود؟ (لغو: ۰)' },
      { step: 2, delayDays: 3, channel: 'call', script: 'استعلام مستقیم فرد تصمیم‌گیرنده در واحد خرید یا توسعه بازار.' },
      { step: 3, delayDays: 7, channel: 'whatsapp', script: 'پیام جمع‌بندی محترمانه همراه با پیشنهاد ارسال کاتالوگ قیمت.' },
    ],
    followUpTipFa: 'در فروش B2B هیچ‌گاه پیام اول را بدون تأیید انسانی ارسال نکنید.',
  },
];

export function ensurePlaybooksSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS local_playbooks (
      id TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      name TEXT NOT NULL,
      industry TEXT NOT NULL,
      pack_json TEXT NOT NULL,
      imported_at TEXT NOT NULL
    );
  `);
}

export function validatePlaybookPack(raw: unknown): PlaybookPack {
  const p = raw as Partial<PlaybookPack>;
  if (!p || p.schema !== 'lead-radar-playbook-v1') throw new Error('نسخه یا قالب بسته پلی‌بوک معتبر نیست (lead-radar-playbook-v1).');
  const id = String(p.id ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60);
  const name = String(p.name ?? '').trim().slice(0, 120);
  const version = String(p.version ?? '1.0.0').trim().slice(0, 24);
  if (!id || !name || !Array.isArray(p.steps) || p.steps.length === 0 || p.steps.length > 6) {
    throw new Error('بسته پلی‌بوک باید دارای id، name و بین ۱ تا ۶ مرحله باشد.');
  }
  return {
    schema: 'lead-radar-playbook-v1',
    id,
    version,
    name,
    industry: String(p.industry ?? 'general').slice(0, 40),
    descriptionFa: String(p.descriptionFa ?? '').slice(0, 300),
    steps: p.steps.map((s, idx) => ({
      step: idx + 1,
      delayDays: Math.max(0, Math.min(30, Math.trunc(Number(s.delayDays) || 0))),
      channel: String(s.channel ?? 'whatsapp').slice(0, 30),
      script: String(s.script ?? '').slice(0, 1500),
    })),
    followUpTipFa: String(p.followUpTipFa ?? '').slice(0, 300),
  };
}

export function installPlaybooksRoutes(app: Express): void {
  ensurePlaybooksSchema();

  app.get('/api/playbooks', (_req, res) => {
    const rows = db.prepare('SELECT pack_json FROM local_playbooks ORDER BY imported_at DESC').all() as unknown as Array<{ pack_json: string }>;
    const imported = rows.map((r) => JSON.parse(r.pack_json) as PlaybookPack);
    res.json({ marketplaceBackend: false, localOnly: true, playbooks: [...BUILTIN_PLAYBOOKS, ...imported] });
  });

  app.post('/api/playbooks/import', (req, res) => {
    try {
      const pack = validatePlaybookPack(req.body);
      db.prepare(`
        INSERT INTO local_playbooks (id, version, name, industry, pack_json, imported_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET version = excluded.version, name = excluded.name, pack_json = excluded.pack_json, imported_at = excluded.imported_at
      `).run(pack.id, pack.version, pack.name, pack.industry, JSON.stringify(pack), new Date().toISOString());
      res.status(201).json({ ok: true, pack });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ورود بسته پلی‌بوک ناموفق بود.' });
    }
  });

  app.get('/api/playbooks/:id/export', (req, res) => {
    const id = String(req.params.id);
    const builtin = BUILTIN_PLAYBOOKS.find((p) => p.id === id);
    const row = !builtin ? (db.prepare('SELECT pack_json FROM local_playbooks WHERE id = ?').get(id) as { pack_json: string } | undefined) : undefined;
    const pack = builtin ?? (row ? JSON.parse(row.pack_json) : null);
    if (!pack) return res.status(404).json({ error: 'پلی‌بوک یافت نشد.' });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="playbook-${id}.json"`);
    res.send(JSON.stringify(pack, null, 2));
  });
}
