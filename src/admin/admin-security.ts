import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const ADMIN_SESSION_COOKIE = 'lr_admin_session';
export const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const ADMIN_SESSION_ROTATE_AFTER_MS = 60 * 60 * 1000; // rotate every 1 hour

const AUDIT_BLOB_PATH = 'lead-radar-admin/audit-log.json';
const LOCKOUT_BLOB_PATH = 'lead-radar-admin/auth-lockout.json';

export type AdminAuditAction =
  | 'login'
  | 'login_failed'
  | 'logout'
  | 'session_rotated'
  | 'issue'
  | 'revoke'
  | 'restore'
  | 'hwid_reset_approve'
  | 'hwid_reset_reject'
  | 'sales_config'
  | 'cloud_key_rotate';

export interface AdminAuditEntry {
  id: string;
  at: string;
  action: AdminAuditAction;
  actor: string;
  targetId: string;
  detail: string;
}

export interface LockoutEntry {
  count: number;
  firstAttemptAt: number;
  lockedUntil: number;
}

function equalHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length || !/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function hashAdminPasswordScrypt(password: string, saltHex?: string): string {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : randomBytes(16);
  const derived = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyAdminPassword(
  password: string,
  env: { APP_PASSWORD_SCRYPT?: string; APP_PASSWORD_SHA256?: string } = process.env,
): { ok: boolean; method: 'scrypt' | 'legacy-sha256' | 'unconfigured'; needsMigration: boolean } {
  const scryptValue = (env.APP_PASSWORD_SCRYPT || '').trim();
  if (scryptValue) {
    const parts = scryptValue.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') {
      return { ok: false, method: 'scrypt', needsMigration: false };
    }
    const [, saltHex, expectedHex] = parts;
    if (!saltHex || !expectedHex || !/^[0-9a-f]{32,}$/i.test(saltHex) || !/^[0-9a-f]{128}$/i.test(expectedHex)) {
      return { ok: false, method: 'scrypt', needsMigration: false };
    }
    try {
      const actualHex = scryptSync(password, Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 }).toString('hex');
      return { ok: equalHex(actualHex, expectedHex), method: 'scrypt', needsMigration: false };
    } catch {
      return { ok: false, method: 'scrypt', needsMigration: false };
    }
  }

  const shaValue = (env.APP_PASSWORD_SHA256 || '').trim();
  if (shaValue) {
    const actualHex = createHash('sha256').update(password).digest('hex');
    const ok = equalHex(actualHex, shaValue);
    return { ok, method: 'legacy-sha256', needsMigration: ok };
  }

  return { ok: false, method: 'unconfigured', needsMigration: false };
}

export function isAdminAuthConfigured(env: {
  APP_PASSWORD_SCRYPT?: string;
  APP_PASSWORD_SHA256?: string;
  APP_SESSION_SECRET?: string;
} = process.env): boolean {
  return Boolean((env.APP_PASSWORD_SCRYPT || env.APP_PASSWORD_SHA256) && env.APP_SESSION_SECRET);
}

// --- Optional RFC 6238 TOTP 2FA ---
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function decodeBase32(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpCode(secretBase32: string, nowMs = Date.now(), stepSeconds = 30): string {
  const key = decodeBase32(secretBase32);
  if (key.length < 10) throw new Error('TOTP secret too short');
  const counter = Math.floor(nowMs / 1000 / stepSeconds);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = createHmac('sha1', key).update(buf).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const binary =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, submitted: string, nowMs = Date.now()): boolean {
  const clean = submitted.replace(/\D/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  for (const drift of [-1, 0, 1]) {
    const expected = generateTotpCode(secretBase32, nowMs + drift * 30_000);
    if (timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) return true;
  }
  return false;
}

// --- Session signing & rotation ---
export interface ParsedAdminSession {
  version: 'v2';
  sid: string;
  iat: number;
  exp: number;
}

export function createSignedAdminSession(secret: string, nowMs = Date.now()): { token: string; session: ParsedAdminSession } {
  const sid = randomBytes(16).toString('hex');
  const iat = nowMs;
  const exp = nowMs + ADMIN_SESSION_TTL_MS;
  const payload = `v2.${sid}.${iat}.${exp}`;
  const sig = createHmac('sha256', secret).update(payload).digest('hex');
  return { token: `${payload}.${sig}`, session: { version: 'v2', sid, iat, exp } };
}

export function parseSignedAdminSession(rawCookie: string | undefined, secret: string, nowMs = Date.now()): ParsedAdminSession | null {
  if (!rawCookie || !secret) return null;
  const parts = rawCookie.split('.');
  if (parts.length !== 5 || parts[0] !== 'v2') return null;
  const [version, sid, iatText, expText, sig] = parts;
  const iat = Number(iatText);
  const exp = Number(expText);
  if (
    version !== 'v2' ||
    !sid ||
    !/^[0-9a-f]{32}$/i.test(sid) ||
    !Number.isSafeInteger(iat) ||
    !Number.isSafeInteger(exp) ||
    exp <= nowMs ||
    iat > nowMs + 60_000
  ) {
    return null;
  }
  const payload = `v2.${sid}.${iatText}.${expText}`;
  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  if (!sig || !equalHex(sig, expected)) return null;
  return { version: 'v2', sid, iat, exp };
}

export function shouldRotateSession(session: ParsedAdminSession, nowMs = Date.now()): boolean {
  return nowMs - session.iat >= ADMIN_SESSION_ROTATE_AFTER_MS;
}

// --- Persistent Lockout + Audit Log (Vercel Blob with in-memory fallback) ---
const memLockouts = new Map<string, LockoutEntry>();
const memAuditLog: AdminAuditEntry[] = [];

export function hashIpKey(ip: string): string {
  return createHash('sha256').update(`lr-admin-ip::${ip || 'unknown'}`).digest('hex').slice(0, 24);
}

async function readBlobJson<T>(pathname: string, fallback: T): Promise<T> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return fallback;
  try {
    const listRes = await fetch(`https://blob.vercel-storage.com?prefix=${encodeURIComponent(pathname)}`, {
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
    });
    if (!listRes.ok) return fallback;
    const data = (await listRes.json()) as { blobs?: Array<{ pathname: string; url: string }> };
    const found = data.blobs?.find((b) => b.pathname === pathname);
    if (!found) return fallback;
    const fileRes = await fetch(found.url, { cache: 'no-store' });
    if (!fileRes.ok) return fallback;
    return (await fileRes.json()) as T;
  } catch {
    return fallback;
  }
}

async function writeBlobJson(pathname: string, value: unknown): Promise<void> {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return;
  try {
    await fetch(`https://blob.vercel-storage.com/${pathname}`, {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json; charset=utf-8',
        'x-api-version': '7',
        'x-add-random-suffix': '0',
        'x-allow-overwrite': '1',
      },
      body: JSON.stringify(value, null, 2),
    });
  } catch {
    // Non-fatal: keep in-memory copy updated.
  }
}

export async function checkLoginLockout(ip: string, nowMs = Date.now()): Promise<{ locked: boolean; retryAfterSeconds: number }> {
  const key = hashIpKey(ip);
  let entry = memLockouts.get(key);
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const map = await readBlobJson<Record<string, LockoutEntry>>(LOCKOUT_BLOB_PATH, {});
    if (map[key]) {
      entry = map[key];
      memLockouts.set(key, entry);
    }
  }
  if (entry && entry.lockedUntil > nowMs) {
    return { locked: true, retryAfterSeconds: Math.ceil((entry.lockedUntil - nowMs) / 1000) };
  }
  return { locked: false, retryAfterSeconds: 0 };
}

export async function recordLoginFailure(ip: string, nowMs = Date.now()): Promise<LockoutEntry> {
  const key = hashIpKey(ip);
  const windowMs = 15 * 60_000;
  let store: Record<string, LockoutEntry> = Object.fromEntries(memLockouts.entries());
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    store = { ...store, ...(await readBlobJson<Record<string, LockoutEntry>>(LOCKOUT_BLOB_PATH, {})) };
  }
  // Prune expired entries
  for (const [k, v] of Object.entries(store)) {
    if (nowMs - v.firstAttemptAt > 2 * 60 * 60_000 && v.lockedUntil < nowMs) delete store[k];
  }
  const prev = store[key];
  let next: LockoutEntry;
  if (!prev || nowMs - prev.firstAttemptAt > windowMs) {
    next = { count: 1, firstAttemptAt: nowMs, lockedUntil: 0 };
  } else {
    const count = prev.count + 1;
    const lockedUntil = count >= 10 ? nowMs + 60 * 60_000 : count >= 5 ? nowMs + 15 * 60_000 : 0;
    next = { count, firstAttemptAt: prev.firstAttemptAt, lockedUntil };
  }
  store[key] = next;
  memLockouts.set(key, next);
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    await writeBlobJson(LOCKOUT_BLOB_PATH, store);
  }
  return next;
}

export async function clearLoginFailures(ip: string): Promise<void> {
  const key = hashIpKey(ip);
  memLockouts.delete(key);
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const store = await readBlobJson<Record<string, LockoutEntry>>(LOCKOUT_BLOB_PATH, {});
    if (key in store) {
      delete store[key];
      await writeBlobJson(LOCKOUT_BLOB_PATH, store);
    }
  }
}

export async function appendAdminAuditLog(entry: Omit<AdminAuditEntry, 'id' | 'at'>): Promise<AdminAuditEntry> {
  const full: AdminAuditEntry = {
    id: `AUD-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
    at: new Date().toISOString(),
    action: entry.action,
    actor: String(entry.actor || 'admin').slice(0, 60),
    targetId: String(entry.targetId || '').slice(0, 80),
    detail: String(entry.detail || '').slice(0, 240),
  };
  memAuditLog.unshift(full);
  if (memAuditLog.length > 500) memAuditLog.length = 500;
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const existing = await readBlobJson<AdminAuditEntry[]>(AUDIT_BLOB_PATH, []);
    const updated = [full, ...(Array.isArray(existing) ? existing : [])].slice(0, 500);
    await writeBlobJson(AUDIT_BLOB_PATH, updated);
  }
  return full;
}

export async function readAdminAuditLog(limit = 100): Promise<AdminAuditEntry[]> {
  const max = Math.max(1, Math.min(500, limit));
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const entries = await readBlobJson<AdminAuditEntry[]>(AUDIT_BLOB_PATH, memAuditLog);
    return (Array.isArray(entries) ? entries : []).slice(0, max);
  }
  return memAuditLog.slice(0, max);
}
