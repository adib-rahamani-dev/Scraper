import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_ROTATE_AFTER_MS,
  checkLoginLockout,
  clearLoginFailures,
  createSignedAdminSession,
  generateTotpCode,
  hashAdminPasswordScrypt,
  hashIpKey,
  parseSignedAdminSession,
  recordLoginFailure,
  shouldRotateSession,
  verifyAdminPassword,
  verifyTotpCode,
} from '../src/admin/admin-security.js';
import { createVercelAdminApp } from '../src/admin/vercel-admin.js';

const origEnv = { ...process.env };

afterEach(() => {
  process.env = { ...origEnv };
});

describe('admin security hardening (Item 2)', () => {
  it('verifies salted scrypt hashes and flags legacy unsalted SHA-256 for migration', () => {
    const scryptHash = hashAdminPasswordScrypt('S3cureAdmin!2026');
    expect(scryptHash.startsWith('scrypt$')).toBe(true);
    expect(verifyAdminPassword('S3cureAdmin!2026', { APP_PASSWORD_SCRYPT: scryptHash })).toEqual({
      ok: true,
      method: 'scrypt',
      needsMigration: false,
    });
    expect(verifyAdminPassword('wrong', { APP_PASSWORD_SCRYPT: scryptHash }).ok).toBe(false);

    const legacySha = createHash('sha256').update('LegacyPass!').digest('hex');
    expect(verifyAdminPassword('LegacyPass!', { APP_PASSWORD_SHA256: legacySha })).toEqual({
      ok: true,
      method: 'legacy-sha256',
      needsMigration: true,
    });
    expect(verifyAdminPassword('wrong', { APP_PASSWORD_SHA256: legacySha }).ok).toBe(false);
  });

  it('verifies optional RFC 6238 TOTP 2FA within ±1 time step', () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const now = 1_767_100_000_000;
    const code = generateTotpCode(secret, now);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code, now)).toBe(true);
    expect(verifyTotpCode(secret, code, now + 29_000)).toBe(true);
    expect(verifyTotpCode(secret, code, now + 180_000)).toBe(false);
    expect(verifyTotpCode(secret, '000000', now)).toBe(false);
  });

  it('signs v2 sessions, rejects tampering/expiry, and flags rotation after 1 hour', () => {
    const secret = 'super-secret-session-key-12345';
    const now = Date.now();
    const { token, session } = createSignedAdminSession(secret, now);
    expect(parseSignedAdminSession(token, secret, now)).toEqual(session);
    expect(parseSignedAdminSession(`${token}x`, secret, now)).toBeNull();
    expect(parseSignedAdminSession(token, 'other-secret', now)).toBeNull();
    expect(parseSignedAdminSession(token, secret, session.exp + 1000)).toBeNull();
    expect(shouldRotateSession(session, now + 10_000)).toBe(false);
    expect(shouldRotateSession(session, now + ADMIN_SESSION_ROTATE_AFTER_MS + 1)).toBe(true);
  });

  it('locks out repeated failures using hashed IPs and clears after success', async () => {
    const ip = '203.0.113.42';
    expect(hashIpKey(ip)).not.toContain(ip);
    await clearLoginFailures(ip);
    for (let i = 0; i < 4; i++) {
      await recordLoginFailure(ip);
      expect((await checkLoginLockout(ip)).locked).toBe(false);
    }
    await recordLoginFailure(ip);
    const locked = await checkLoginLockout(ip);
    expect(locked.locked).toBe(true);
    expect(locked.retryAfterSeconds).toBeGreaterThan(0);
    await clearLoginFailures(ip);
    expect((await checkLoginLockout(ip)).locked).toBe(false);
  });

  it('enforces scrypt + TOTP + lockout + audit log in Vercel Admin HTTP routes', async () => {
    const secret = 'test-session-secret-0987654321';
    const totpSecret = 'JBSWY3DPEHPK3PXP';
    process.env.APP_PASSWORD_SCRYPT = hashAdminPasswordScrypt('AdminStrong#2026');
    process.env.APP_SESSION_SECRET = secret;
    process.env.APP_ADMIN_TOTP_SECRET = totpSecret;
    process.env.ADMIN_COOKIE_INSECURE = '1';
    delete process.env.BLOB_READ_WRITE_TOKEN;

    const app = createVercelAdminApp();
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const meRes = await fetch(`${base}/api/admin/me`);
      const me = (await meRes.json()) as any;
      expect(me.totpRequired).toBe(true);
      expect(me.usingLegacyHash).toBe(false);

      // Missing TOTP fails
      const badTotp = await fetch(`${base}/api/admin/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.10' },
        body: JSON.stringify({ password: 'AdminStrong#2026', totpCode: '111111' }),
      });
      expect(badTotp.status).toBe(401);

      // Valid login with scrypt + TOTP succeeds
      const loginRes = await fetch(`${base}/api/admin/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.10' },
        body: JSON.stringify({ password: 'AdminStrong#2026', totpCode: generateTotpCode(totpSecret) }),
      });
      expect(loginRes.status).toBe(200);
      const setCookie = loginRes.headers.get('set-cookie') ?? '';
      expect(setCookie).toContain(`${ADMIN_SESSION_COOKIE}=v2.`);
      const cookieHeader = setCookie.split(';')[0]!;

      // Audit log works and records login + failed attempt
      const auditRes = await fetch(`${base}/api/admin/audit-log`, {
        headers: { cookie: cookieHeader },
      });
      expect(auditRes.status).toBe(200);
      const audit = (await auditRes.json()) as { entries: Array<{ action: string }> };
      expect(audit.entries.some((e) => e.action === 'login')).toBe(true);
      expect(audit.entries.some((e) => e.action === 'login_failed')).toBe(true);

      // Explicit session rotation works
      const rotRes = await fetch(`${base}/api/admin/rotate-session`, {
        method: 'POST',
        headers: { cookie: cookieHeader },
      });
      expect(rotRes.status).toBe(200);
      expect(rotRes.headers.get('set-cookie')).toContain(`${ADMIN_SESSION_COOKIE}=v2.`);
    } finally {
      server.close();
    }
  });
});
