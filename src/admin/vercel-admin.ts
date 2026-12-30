import { createHash, randomBytes } from 'node:crypto';
import express from 'express';
import { formatHwidCode, issueLicenseToken, type LicensePlan } from '../shared/license.js';
import { mountVercelCloudRelay } from './cloud-relay-routes.js';
import { mountHwidResetRoutes } from './hwid-reset-routes.js';
import { mountAdminOpsRoutes } from './ops-routes.js';
import { renderAdminHtml } from './admin-html.js';
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_MS,
  appendAdminAuditLog,
  checkLoginLockout,
  clearLoginFailures,
  createSignedAdminSession,
  isAdminAuthConfigured,
  parseSignedAdminSession,
  readAdminAuditLog,
  recordLoginFailure,
  shouldRotateSession,
  verifyAdminPassword,
  verifyTotpCode,
  type ParsedAdminSession,
} from './admin-security.js';

export type CustomerLicenseRecord = {
  lid: string;
  lidHash: string;
  customer: string;
  phone: string;
  note: string;
  plan: LicensePlan;
  hwidCode: string;
  hwidHash: string;
  issuedAt: string;
  expiresAt: string | null;
  status: 'active' | 'revoked';
  token: string;
};

const BLOB_PATH = 'lead-radar-admin/licenses.json';
const SALES_BLOB_PATH = 'lead-radar-admin/sales-config.json';
const SESSION_COOKIE = ADMIN_SESSION_COOKIE;
const SESSION_TTL_MS = ADMIN_SESSION_TTL_MS;

export type AdminSalesConfig = {
  brandName: string;
  telegramUrl: string;
  whatsappUrl: string;
  phone: string;
  supportNote: string;
};

function readCookie(req: express.Request, name: string): string | undefined {
  return req.headers.cookie
    ?.split(';')
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

function getAdminSession(req: express.Request): ParsedAdminSession | null {
  const secret = process.env.APP_SESSION_SECRET || '';
  if (!isAdminAuthConfigured()) return null;
  return parseSignedAdminSession(readCookie(req, SESSION_COOKIE), secret);
}

function isAdminAuthenticated(req: express.Request): boolean {
  return Boolean(getAdminSession(req));
}

function issueSessionCookie(res: express.Response, secret: string): ParsedAdminSession {
  const { token, session } = createSignedAdminSession(secret);
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.ADMIN_COOKIE_INSECURE !== '1',
    sameSite: 'strict',
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  return session;
}

async function readLicensesBlob(): Promise<CustomerLicenseRecord[]> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error('BLOB_READ_WRITE_TOKEN تنظیم نشده است.');
  const listRes = await fetch(`https://blob.vercel-storage.com?prefix=${encodeURIComponent(BLOB_PATH)}`, {
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!listRes.ok) throw new Error(`خطا در خواندن لیست Blob: ${listRes.status}`);
  const data = (await listRes.json()) as { blobs?: Array<{ pathname: string; url: string }> };
  const found = data.blobs?.find((b) => b.pathname === BLOB_PATH);
  if (!found) return [];
  const fileRes = await fetch(found.url, { cache: 'no-store' });
  if (!fileRes.ok) return [];
  const parsed = await fileRes.json().catch(() => []);
  return Array.isArray(parsed) ? (parsed as CustomerLicenseRecord[]) : [];
}

async function writeLicensesBlob(records: CustomerLicenseRecord[]): Promise<void> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error('BLOB_READ_WRITE_TOKEN تنظیم نشده است.');
  const res = await fetch(`https://blob.vercel-storage.com/${BLOB_PATH}`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=utf-8',
      'x-api-version': '7',
      'x-add-random-suffix': '0',
      'x-allow-overwrite': '1',
    },
    body: JSON.stringify(records, null, 2),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`ذخیره در Vercel Blob ناموفق بود (${res.status}): ${errText}`);
  }
}

async function readSalesConfigBlob(): Promise<AdminSalesConfig> {
  const fallback: AdminSalesConfig = {
    brandName: 'رادار سرنخ (Lead Radar Studio)',
    telegramUrl: '',
    whatsappUrl: '',
    phone: '',
    supportNote: 'برای استعلام قیمت و دریافت کلید لایسنس با تیم فروش در ارتباط باشید.',
  };
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return fallback;
  const listRes = await fetch(`https://blob.vercel-storage.com?prefix=${encodeURIComponent(SALES_BLOB_PATH)}`, {
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!listRes.ok) return fallback;
  const data = (await listRes.json()) as { blobs?: Array<{ pathname: string; url: string }> };
  const found = data.blobs?.find((b) => b.pathname === SALES_BLOB_PATH);
  if (!found) return fallback;
  const fileRes = await fetch(found.url, { cache: 'no-store' });
  if (!fileRes.ok) return fallback;
  const parsed = (await fileRes.json().catch(() => ({}))) as Partial<AdminSalesConfig>;
  return { ...fallback, ...parsed };
}

async function writeSalesConfigBlob(cfg: AdminSalesConfig): Promise<void> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error('BLOB_READ_WRITE_TOKEN تنظیم نشده است.');
  const res = await fetch(`https://blob.vercel-storage.com/${SALES_BLOB_PATH}`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json; charset=utf-8',
      'x-api-version': '7',
      'x-add-random-suffix': '0',
      'x-allow-overwrite': '1',
    },
    body: JSON.stringify(cfg, null, 2),
  });
  if (!res.ok) throw new Error(`ذخیره تنظیمات فروش در Blob ناموفق بود (${res.status})`);
}

function normalizeHwid(input: string): string {
  const clean = input.trim().replace(/^LRHW-/i, '');
  if (!/^[a-f0-9]{64}$/i.test(clean)) {
    throw new Error('کد HWID باید ۶۴ کاراکتر هگز (با پیشوند LRHW- یا بدون آن) باشد.');
  }
  return clean.toLowerCase();
}

export function createVercelAdminApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  app.get(['/', '/admin'], (_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(renderAdminHtml());
  });

  app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'lead-radar-admin' }));

  app.get('/api/public/revocations', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const all = await readLicensesBlob();
      const revokedHashes = all.filter((x) => x.status === 'revoked').map((x) => x.lidHash);
      res.json({ revokedHashes, updatedAt: new Date().toISOString() });
    } catch {
      res.status(503).json({ error: 'فهرست ابطال موقتاً در دسترس نیست.' });
    }
  });

  app.get('/api/admin/me', (req, res) => {
    const configured = isAdminAuthConfigured();
    const session = getAdminSession(req);
    const usingLegacyHash = !process.env.APP_PASSWORD_SCRYPT && Boolean(process.env.APP_PASSWORD_SHA256);
    res.json({
      authenticated: Boolean(session),
      configured,
      totpRequired: Boolean(process.env.APP_ADMIN_TOTP_SECRET),
      usingLegacyHash,
    });
  });

  app.post('/api/admin/login', async (req, res) => {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || 'unknown').split(',')[0]!.trim();
    const lockout = await checkLoginLockout(ip);
    if (lockout.locked) {
      res.setHeader('Retry-After', String(lockout.retryAfterSeconds));
      return res.status(429).json({
        error: `تلاش‌های ناموفق بیش از حد مجاز است؛ ${Math.ceil(lockout.retryAfterSeconds / 60)} دقیقه بعد دوباره تلاش کنید.`,
      });
    }
    const secret = process.env.APP_SESSION_SECRET || '';
    if (!isAdminAuthConfigured() || !secret) {
      return res.status(503).json({ error: 'رمز مدیریت روی Vercel تنظیم نشده است.' });
    }
    const passwordCheck = verifyAdminPassword(String(req.body?.password ?? ''));
    if (!passwordCheck.ok) {
      await recordLoginFailure(ip);
      await appendAdminAuditLog({ action: 'login_failed', actor: 'anonymous', targetId: 'admin', detail: 'invalid_password' });
      return res.status(401).json({ error: 'رمز ورود نادرست است.' });
    }
    const totpSecret = (process.env.APP_ADMIN_TOTP_SECRET || '').trim();
    if (totpSecret) {
      const code = String(req.body?.totpCode ?? '');
      if (!verifyTotpCode(totpSecret, code)) {
        await recordLoginFailure(ip);
        await appendAdminAuditLog({ action: 'login_failed', actor: 'anonymous', targetId: 'admin', detail: 'invalid_totp' });
        return res.status(401).json({ error: 'کد دو مرحله‌ای (2FA) نادرست یا منقضی است.' });
      }
    }
    await clearLoginFailures(ip);
    const session = issueSessionCookie(res, secret);
    await appendAdminAuditLog({
      action: 'login',
      actor: 'admin',
      targetId: session.sid.slice(0, 8),
      detail: passwordCheck.needsMigration ? 'method=legacy-sha256 (upgrade to APP_PASSWORD_SCRYPT recommended)' : `method=${passwordCheck.method}`,
    });
    res.json({ ok: true, needsHashMigration: passwordCheck.needsMigration });
  });

  app.post('/api/admin/logout', async (_req, res) => {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    await appendAdminAuditLog({ action: 'logout', actor: 'admin', targetId: 'session', detail: 'logout' });
    res.json({ ok: true });
  });

  const requireAdmin: express.RequestHandler = (req, res, next) => {
    const session = getAdminSession(req);
    if (!session) return res.status(401).json({ error: 'لطفاً وارد پنل مدیریت شوید.' });
    const secret = process.env.APP_SESSION_SECRET || '';
    if (secret && shouldRotateSession(session)) {
      issueSessionCookie(res, secret);
      void appendAdminAuditLog({ action: 'session_rotated', actor: 'admin', targetId: session.sid.slice(0, 8), detail: 'auto_rotate' });
    }
    next();
  };

  mountVercelCloudRelay(app, requireAdmin);
  mountHwidResetRoutes(app, {
    requireAdmin,
    readLicenses: readLicensesBlob,
    writeLicenses: writeLicensesBlob,
  });
  mountAdminOpsRoutes(app, {
    requireAdmin,
    readLicenses: readLicensesBlob,
  });

  app.use('/api/admin', requireAdmin);

  app.post('/api/admin/rotate-session', async (_req, res) => {
    const secret = process.env.APP_SESSION_SECRET || '';
    if (!secret) return res.status(503).json({ error: 'APP_SESSION_SECRET تنظیم نشده است.' });
    const session = issueSessionCookie(res, secret);
    await appendAdminAuditLog({ action: 'session_rotated', actor: 'admin', targetId: session.sid.slice(0, 8), detail: 'manual_rotate' });
    res.json({ ok: true, expiresAt: new Date(session.exp).toISOString() });
  });

  app.get('/api/admin/audit-log', async (req, res) => {
    const limit = Number(req.query.limit) || 100;
    const entries = await readAdminAuditLog(limit);
    res.json({ entries });
  });

  app.get('/api/public/sales-config', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await readSalesConfigBlob());
  });

  app.get('/api/admin/customers', async (_req, res) => {
    try {
      const [items, sales] = await Promise.all([readLicensesBlob(), readSalesConfigBlob()]);
      const nowMs = Date.now();
      const expiringLicenses = items
        .filter((item) => item.status === 'active' && item.expiresAt)
        .map((item) => ({
          lid: item.lid,
          customer: item.customer,
          plan: item.plan,
          expiresAt: item.expiresAt,
          daysRemaining: Math.ceil((Date.parse(item.expiresAt!) - nowMs) / 86_400_000),
        }))
        .filter((item) => Number.isFinite(item.daysRemaining) && item.daysRemaining >= 0 && item.daysRemaining <= 7)
        .sort((a, b) => a.daysRemaining - b.daysRemaining);
      res.json({ items, sales, expiringLicenses });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'خواندن اطلاعات ناموفق بود.' });
    }
  });

  app.post('/api/admin/sales-config', async (req, res) => {
    try {
      const b = req.body ?? {};
      const current = await readSalesConfigBlob();
      const next: AdminSalesConfig = {
        brandName: String(b.brandName ?? current.brandName).trim().slice(0, 120) || current.brandName,
        telegramUrl: String(b.telegramUrl ?? current.telegramUrl).trim().slice(0, 300),
        whatsappUrl: String(b.whatsappUrl ?? current.whatsappUrl).trim().slice(0, 300),
        phone: String(b.phone ?? current.phone).trim().slice(0, 40),
        supportNote: String(b.supportNote ?? current.supportNote).trim().slice(0, 400),
      };
      await writeSalesConfigBlob(next);
      await appendAdminAuditLog({ action: 'sales_config', actor: 'admin', targetId: 'sales-config', detail: 'updated sales channels' });
      res.json({ ok: true, config: next });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ذخیره تنظیمات فروش انجام نشد.' });
    }
  });

  app.post('/api/admin/licenses/issue', async (req, res) => {
    try {
      const privateKey = (process.env.LICENSE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
      const cmkHex = (process.env.LICENSE_CMK_HEX || '').trim();
      if (!privateKey || cmkHex.length !== 64) {
        throw new Error('کلیدهای امضای لایسنس (LICENSE_PRIVATE_KEY / LICENSE_CMK_HEX) روی سرور Vercel تنظیم نشده‌اند.');
      }
      const cmk = Buffer.from(cmkHex, 'hex');
      const b = req.body ?? {};
      const hwidHash = normalizeHwid(String(b.hwid ?? ''));
      const customer = String(b.customer ?? '').trim();
      if (customer.length < 2) throw new Error('نام مشتری را وارد کنید.');
      const rawPlan = String(b.plan ?? 'pro').trim().toLowerCase();
      const plan = (
        rawPlan === 'standard' ? 'basic'
          : rawPlan === 'enterprise' ? 'team'
            : ['trial', 'basic', 'pro', 'team'].includes(rawPlan) ? rawPlan
              : 'pro'
      ) as LicensePlan;
      const rawDays = String(b.days ?? (plan === 'trial' ? '7' : '365'));
      let days: number | null = null;
      if (rawDays !== 'lifetime') {
        const parsed = Number(rawDays);
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 36500) {
          throw new Error('مدت اعتبار باید عددی بین ۱ تا ۳۶۵۰۰ روز یا lifetime باشد.');
        }
        days = Math.trunc(parsed);
      }
      const lid = `LIC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`;

      const token = issueLicenseToken({
        lid,
        customer,
        plan,
        hwidHash,
        days,
        cmk,
        privateKeyPem: privateKey,
      });

      const now = new Date();
      const record: CustomerLicenseRecord = {
        lid,
        lidHash: createHash('sha256').update(lid).digest('hex'),
        customer,
        phone: String(b.phone ?? '').trim(),
        note: String(b.note ?? '').trim(),
        plan,
        hwidCode: formatHwidCode(hwidHash),
        hwidHash,
        issuedAt: now.toISOString(),
        expiresAt: days === null ? null : new Date(now.getTime() + days * 86_400_000).toISOString(),
        status: 'active',
        token,
      };

      const existing = await readLicensesBlob();
      const updated = [record, ...existing];
      await writeLicensesBlob(updated);
      await appendAdminAuditLog({
        action: 'issue',
        actor: 'admin',
        targetId: lid,
        detail: `plan=${plan} days=${days ?? 'lifetime'}`,
      });
      res.status(201).json({ record, token });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'صدور لایسنس انجام نشد.' });
    }
  });

  app.post('/api/admin/licenses/:lid/revoke', async (req, res) => {
    try {
      const lid = String(req.params.lid);
      const items = await readLicensesBlob();
      if (!items.some((item) => item.lid === lid)) return res.status(404).json({ error: 'لایسنس یافت نشد.' });
      const updated = items.map((item) => (item.lid === lid ? { ...item, status: 'revoked' as const } : item));
      await writeLicensesBlob(updated);
      await appendAdminAuditLog({ action: 'revoke', actor: 'admin', targetId: lid, detail: 'revoked' });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ابطال ممکن نشد.' });
    }
  });

  app.post('/api/admin/licenses/:lid/restore', async (req, res) => {
    try {
      const lid = String(req.params.lid);
      const items = await readLicensesBlob();
      if (!items.some((item) => item.lid === lid)) return res.status(404).json({ error: 'لایسنس یافت نشد.' });
      const updated = items.map((item) => (item.lid === lid ? { ...item, status: 'active' as const } : item));
      await writeLicensesBlob(updated);
      await appendAdminAuditLog({ action: 'restore', actor: 'admin', targetId: lid, detail: 'restored' });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'بازیابی ممکن نشد.' });
    }
  });

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[vercel-admin]', err);
    res.status(500).json({ error: 'خطای داخلی سرور مدیریت' });
  });

  return app;
}
