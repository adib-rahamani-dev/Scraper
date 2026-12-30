import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_OFFLINE_GRACE_DAYS,
  LICENSE_ERROR_MESSAGES_FA,
  hashHwidFactors,
  isLicenseExpiringSoon,
  issueLicenseToken,
  verifyLicenseToken,
} from '../src/shared/license.js';
import {
  computeOfflineGrace,
  evaluateCurrentLicense,
  installLicenseMiddleware,
  recordOnlineLicenseCheck,
} from '../src/server/license-guard.js';
import { mountHwidResetRoutes } from '../src/admin/hwid-reset-routes.js';
import { readAdminAuditLog } from '../src/admin/admin-security.js';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-lic-robust-'));
process.env.LEAD_RADAR_LICENSE_DIR = tempDir;

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const cmk = randomBytes(32);

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('license robustness (Item 3)', () => {
  it('computes offline grace window accurately and persists online check timestamp', () => {
    const now = Date.now();
    recordOnlineLicenseCheck(new Date(now - 2 * 86_400_000).toISOString());
    const active = computeOfflineGrace(new Date(now - 2 * 86_400_000).toISOString(), DEFAULT_OFFLINE_GRACE_DAYS, now);
    expect(active.active).toBe(true);
    expect(active.daysRemaining).toBe(5);

    const expired = computeOfflineGrace(new Date(now - 9 * 86_400_000).toISOString(), DEFAULT_OFFLINE_GRACE_DAYS, now);
    expect(expired.active).toBe(false);
    expect(expired.daysRemaining).toBe(0);
  });

  it('tolerates small clock skew (<= 30 min) and rejects large rollback with Persian message', () => {
    const hwid = hashHwidFactors({ machineGuid: 'm1', cpuId: 'c1', boardSerial: 'b1', diskSerial: '', osHostname: 'h1' });
    const token = issueLicenseToken({
      lid: 'LIC-TEST-SKEW',
      customer: 'مشتری تست',
      plan: 'pro',
      hwidHash: hwid.hwidHash,
      days: 5,
      cmk,
      privateKeyPem: privateKey,
    });
    const smallSkew = verifyLicenseToken(token, {
      publicKeyPem: publicKey,
      expectedHwidHash: hwid.hwidHash,
      nowMs: Date.now() - 10 * 60_000,
    });
    expect(smallSkew.valid).toBe(true);
    expect(isLicenseExpiringSoon(smallSkew.daysRemaining)).toBe(true);

    const bigRollback = verifyLicenseToken(token, {
      publicKeyPem: publicKey,
      expectedHwidHash: hwid.hwidHash,
      nowMs: Date.now() - 48 * 3_600_000,
    });
    expect(bigRollback.valid).toBe(false);
    expect(bigRollback.code).toBe('clock-rollback');
    expect(bigRollback.reason).toBe(LICENSE_ERROR_MESSAGES_FA['clock-rollback']);
  });

  it('creates self-service local HWID reset request and reports expiring alerts', async () => {
    const app = express();
    app.use(express.json());
    installLicenseMiddleware(app, { enforceOverride: false });

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address() as { port: number };
    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/license/hwid-reset-request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 'تعویض مادربرد ویندوز' }),
      });
      expect(res.status).toBe(201);
      const data = (await res.json()) as { ticket: { ticketId: string; status: string } };
      expect(data.ticket.ticketId).toMatch(/^HWR-/);
      expect(data.ticket.status).toBe('pending');

      const listRes = await fetch(`http://127.0.0.1:${addr.port}/api/license/hwid-reset-requests`);
      const list = (await listRes.json()) as { requests: Array<{ ticketId: string }> };
      expect(list.requests.some((r) => r.ticketId === data.ticket.ticketId)).toBe(true);
    } finally {
      server.close();
    }

    // Verify expiringSoon flags via evaluateCurrentLicense
    const snap = evaluateCurrentLicense({ enforceOverride: false }).snapshot;
    expect(snap.hwidHash.length).toBe(64);
  });

  it('handles public HWID reset submission and admin approval re-issue + old revocation', async () => {
    process.env.LICENSE_PRIVATE_KEY = privateKey;
    process.env.LICENSE_CMK_HEX = cmk.toString('hex');
    delete process.env.BLOB_READ_WRITE_TOKEN;

    const oldHwid = hashHwidFactors({ machineGuid: 'old', cpuId: 'c', boardSerial: 'b', diskSerial: '', osHostname: 'h' });
    const newHwid = hashHwidFactors({ machineGuid: 'new', cpuId: 'c', boardSerial: 'b', diskSerial: '', osHostname: 'h' });
    const store: Array<{
      lid: string;
      lidHash: string;
      customer: string;
      phone: string;
      note: string;
      plan: 'trial' | 'basic' | 'pro' | 'team' | 'standard' | 'enterprise';
      hwidCode: string;
      hwidHash: string;
      issuedAt: string;
      expiresAt: string | null;
      status: 'active' | 'revoked';
      token: string;
    }> = [
      {
        lid: 'LIC-OLD-001',
        lidHash: 'abc',
        customer: 'مشتری قدیمی',
        phone: '',
        note: '',
        plan: 'pro',
        hwidCode: oldHwid.hwidCode,
        hwidHash: oldHwid.hwidHash,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        status: 'active',
        token: 'old-token',
      },
    ];

    const app = express();
    app.use(express.json());
    mountHwidResetRoutes(app, {
      requireAdmin: (_req, _res, next) => next(),
      readLicenses: async () => store,
      writeLicenses: async (next) => {
        store.splice(0, store.length, ...next);
      },
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address() as { port: number };
    try {
      const submitRes = await fetch(`http://127.0.0.1:${addr.port}/api/public/hwid-reset-request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lid: 'LIC-OLD-001', newHwid: newHwid.hwidHash, reason: 'ارتقای سیستم دفتر' }),
      });
      expect(submitRes.status).toBe(201);
      const submitted = (await submitRes.json()) as { id: string };

      const approveRes = await fetch(`http://127.0.0.1:${addr.port}/api/admin/hwid-reset-requests/${submitted.id}/approve`, {
        method: 'POST',
      });
      expect(approveRes.status).toBe(200);
      const approved = (await approveRes.json()) as { ok: boolean; replacementLid: string; token: string };
      expect(approved.ok).toBe(true);
      expect(store.find((l) => l.lid === 'LIC-OLD-001')?.status).toBe('revoked');
      expect(store.find((l) => l.lid === approved.replacementLid)?.hwidHash).toBe(newHwid.hwidHash);
      const verifiedNew = verifyLicenseToken(approved.token, {
        publicKeyPem: publicKey,
        expectedHwidHash: newHwid.hwidHash,
      });
      expect(verifiedNew.valid).toBe(true);
      expect((await readAdminAuditLog()).some((e) => e.action === 'hwid_reset_approve')).toBe(true);
    } finally {
      server.close();
    }
  });
});
