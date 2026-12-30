import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Express } from 'express';
import { db } from './db.js';
import { ensureCrmSchema } from './crm-routes.js';

export type MobileRole = 'viewer' | 'operator';

interface PairingCodeRecord {
  codeHash: string;
  role: MobileRole;
  expiresAt: number;
  used: boolean;
}

interface MobileSessionRecord {
  tokenHash: string;
  role: MobileRole;
  deviceName: string;
  createdAt: string;
  expiresAt: number;
}

const activeCodes = new Map<string, PairingCodeRecord>();
const activeSessions = new Map<string, MobileSessionRecord>();

function sha256Hex(v: string): string {
  return createHash('sha256').update(v).digest('hex');
}

export function createPairingCode(role: MobileRole = 'viewer', ttlMs = 5 * 60_000): { code: string; role: MobileRole; expiresAt: string } {
  const code = String(randomInt(100_000, 999_999));
  const codeHash = sha256Hex(code);
  const expiresAt = Date.now() + ttlMs;
  activeCodes.set(codeHash, { codeHash, role, expiresAt, used: false });
  return { code, role, expiresAt: new Date(expiresAt).toISOString() };
}

export function redeemPairingCode(code: string, deviceName = 'موبایل'): { token: string; role: MobileRole; expiresAt: string } {
  const clean = String(code ?? '').replace(/\D/g, '');
  if (!/^\d{6}$/.test(clean)) throw new Error('کد جفت‌سازی باید ۶ رقمی باشد.');
  const hash = sha256Hex(clean);
  const rec = activeCodes.get(hash);
  if (!rec || rec.used || Date.now() > rec.expiresAt) {
    throw new Error('کد جفت‌سازی نامعتبر، مصرف‌شده یا منقضی شده است.');
  }
  rec.used = true;
  activeCodes.delete(hash);
  const token = `lrm_${randomBytes(24).toString('hex')}`;
  const tokenHash = sha256Hex(token);
  const expiresAt = Date.now() + 24 * 3_600_000;
  activeSessions.set(tokenHash, {
    tokenHash,
    role: rec.role,
    deviceName: String(deviceName).slice(0, 60),
    createdAt: new Date().toISOString(),
    expiresAt,
  });
  return { token, role: rec.role, expiresAt: new Date(expiresAt).toISOString() };
}

export function verifyMobileToken(rawToken: string | undefined): MobileSessionRecord | null {
  if (!rawToken || !rawToken.startsWith('lrm_')) return null;
  const hash = sha256Hex(rawToken);
  const rec = activeSessions.get(hash);
  if (!rec || Date.now() > rec.expiresAt) return null;
  const ok = timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(rec.tokenHash, 'hex'));
  return ok ? rec : null;
}

export function installMobileCompanionRoutes(app: Express): void {
  ensureCrmSchema(db);

  app.post('/api/mobile/pairing-code', (req, res) => {
    const role: MobileRole = (req.body as { role?: string })?.role === 'operator' ? 'operator' : 'viewer';
    res.status(201).json(createPairingCode(role));
  });

  app.post('/api/mobile/pair', (req, res) => {
    try {
      const b = (req.body ?? {}) as { code?: string; deviceName?: string };
      res.json(redeemPairingCode(String(b.code ?? ''), String(b.deviceName ?? 'موبایل')));
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'جفت‌سازی ناموفق بود.' });
    }
  });

  app.get('/api/mobile/today-queue', (req, res) => {
    const token = String(req.headers['x-mobile-token'] ?? '');
    const session = verifyMobileToken(token);
    if (!session) return res.status(401).json({ error: 'توکن همراه موبایل معتبر نیست.' });
    const rows = db.prepare(`
      SELECT r.id, r.lead_id, r.title, r.due_at, l.title AS lead_title, l.pipeline_stage
      FROM lead_reminders r
      JOIN leads l ON l.id = r.lead_id
      WHERE r.done = 0
      ORDER BY r.due_at ASC
      LIMIT 50
    `).all();
    res.json({ role: session.role, canAct: session.role === 'operator', items: rows });
  });

  app.post('/api/mobile/reminders/:id/complete', (req, res) => {
    const token = String(req.headers['x-mobile-token'] ?? '');
    const session = verifyMobileToken(token);
    if (!session) return res.status(401).json({ error: 'توکن همراه موبایل معتبر نیست.' });
    if (session.role !== 'operator') {
      return res.status(403).json({ error: 'نقش «بیننده» اجازه ثبت انجام پیگیری ندارد.' });
    }
    db.prepare('UPDATE lead_reminders SET done = 1, completed_at = ? WHERE id = ?').run(new Date().toISOString(), Number(req.params.id));
    res.json({ ok: true });
  });
}
