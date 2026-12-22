import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { describe, expect, it, vi } from 'vitest';

const isolatedTestDir = vi.hoisted(() => {
  const { mkdtempSync: mkd } = require('node:fs');
  const { tmpdir: td } = require('node:os');
  const { join: jn } = require('node:path');
  const dir = mkd(jn(td(), 'lr-v40-db-'));
  process.env.DATABASE_PATH = jn(dir, 'test.db');
  return dir;
});
import {
  decryptReleasePayload,
  encryptReleasePayload,
  formatHwidCode,
  generateLicenseKeyPair,
  hashHwidFactors,
  issueLicenseToken,
  signClockAnchor,
  verifyClockAnchor,
  verifyLicenseToken,
} from '../src/shared/license.js';
import { activateLicenseToken, evaluateCurrentLicense, installLicenseMiddleware } from '../src/server/license-guard.js';
import { verifyEnvelope, type UpdateTrust } from '../src/shared/update-security.js';
import {
  normalizeIranMobile,
  parseRecipientInput,
  renderOutreachMessage,
  resolveSpintax,
  toInternational98,
} from '../src/shared/outreach.js';
import {
  createOutreachCampaign,
  ensureOutreachSchema,
  getOutreachCampaign,
  listOutreachTemplates,
  saveOutreachTemplate,
  syncOutreachToLeadCrm,
} from '../src/server/outreach-db.js';
import { db } from '../src/server/db.js';

describe('commercial HWID licensing and encrypted delivery', () => {
  it('binds license tokens strictly to hardware ID, expiry, revocation, and clock anchor', () => {
    const { publicKey, privateKey, cmk } = generateLicenseKeyPair();
    const { hwidHash, hwidCode } = hashHwidFactors({
      machineGuid: '04057e1b-81fe-4ce9-b594-58b681a5b2fb',
      cpuId: 'Intel Core i5',
      boardSerial: 'ROG-Z790',
    });
    expect(hwidCode).toMatch(/^LR-[A-F0-9]{4}(?:-[A-F0-9]{4}){4}$/);
    expect(formatHwidCode(hwidHash)).toBe(hwidCode);

    const now = new Date('2026-12-15T10:00:00Z');
    const token = issueLicenseToken({
      lid: 'LIC-TEST-001',
      customer: 'شرکت آزمایشی',
      plan: 'pro',
      hwidHash,
      days: 30,
      cmk,
      privateKeyPem: privateKey,
      now,
    });

    // Valid on matching HWID
    const ok = verifyLicenseToken(token, {
      publicKeyPem: publicKey,
      expectedHwidHash: hwidHash,
      nowMs: now.getTime() + 60_000,
    });
    expect(ok.valid).toBe(true);
    expect(ok.cmk?.equals(cmk)).toBe(true);
    expect(ok.daysRemaining).toBe(30);

    // Rejects different hardware
    const otherHwid = hashHwidFactors({ machineGuid: 'different-pc', cpuId: 'AMD', boardSerial: 'MSI' }).hwidHash;
    const mismatch = verifyLicenseToken(token, {
      publicKeyPem: publicKey,
      expectedHwidHash: otherHwid,
      nowMs: now.getTime(),
    });
    expect(mismatch.valid).toBe(false);
    expect(mismatch.code).toBe('hwid-mismatch');

    // Rejects tampered payload
    const parts = token.split('.');
    const tamperedPayload = Buffer.from(JSON.stringify({ ...ok.payload, plan: 'enterprise' })).toString('base64url');
    const tampered = `${parts[0]}.${tamperedPayload}.${parts[2]}`;
    expect(verifyLicenseToken(tampered, { publicKeyPem: publicKey, expectedHwidHash: hwidHash }).code).toBe('invalid-signature');

    // Rejects expired license
    const expired = verifyLicenseToken(token, {
      publicKeyPem: publicKey,
      expectedHwidHash: hwidHash,
      nowMs: now.getTime() + 31 * 86_400_000,
    });
    expect(expired.valid).toBe(false);
    expect(expired.code).toBe('expired');

    // Rejects clock rollback
    const rollback = verifyLicenseToken(token, {
      publicKeyPem: publicKey,
      expectedHwidHash: hwidHash,
      highWaterTimestampMs: now.getTime() + 10 * 86_400_000,
      nowMs: now.getTime() + 1 * 86_400_000,
    });
    expect(rollback.valid).toBe(false);
    expect(rollback.code).toBe('clock-rollback');

    // Rejects revoked license (both raw id and sha256 hash)
    const lidHash = createHash('sha256').update('LIC-TEST-001').digest('hex');
    const revoked = verifyLicenseToken(token, {
      publicKeyPem: publicKey,
      expectedHwidHash: hwidHash,
      revokedIds: [lidHash],
      nowMs: now.getTime(),
    });
    expect(revoked.valid).toBe(false);
    expect(revoked.code).toBe('revoked');

    // Clock anchor HMAC verification
    const anchor = signClockAnchor(now.getTime(), hwidHash);
    expect(verifyClockAnchor(anchor, hwidHash)).toBe(now.getTime());
    expect(verifyClockAnchor(anchor + 'tamper', hwidHash)).toBeNull();
  });

  it('encrypts release payload with CMK so unauthorized users cannot decrypt GitHub artifacts', () => {
    const { cmk } = generateLicenseKeyPair();
    const { cmk: wrongCmk } = generateLicenseKeyPair();
    const zipFixture = Buffer.from('PK\x03\x04lead-radar-commercial-payload-contents');

    const encrypted = encryptReleasePayload(zipFixture, cmk);
    expect(encrypted.encryptedBuffer.subarray(0, 6).toString('ascii')).toBe('LRENC1');
    expect(encrypted.encryptedBuffer.includes(Buffer.from('lead-radar-commercial'))).toBe(false);

    const decrypted = decryptReleasePayload(encrypted.encryptedBuffer, encrypted.releaseKeyWrapped, cmk);
    expect(decrypted.equals(zipFixture)).toBe(true);
    expect(() => decryptReleasePayload(encrypted.encryptedBuffer, encrypted.releaseKeyWrapped, wrongCmk)).toThrow();
  });

  it('validates signed update envelopes with encrypted artifact metadata and revocations', () => {
    const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const trust: UpdateTrust = {
      format: 'lead-radar-update-trust-v1',
      repository: 'owner/releases',
      publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      extensionId: 'a'.repeat(32),
      manifestKey: 'fixture',
    };
    const release = {
      format: 'lead-radar-release-v1',
      version: '4.0.0',
      buildId: '4.0.0-20261215120000',
      url: 'https://github.com/owner/releases/releases/download/v4.0.0/LeadRadar-payload-4.0.0.zip',
      bytes: 1000,
      sha256: 'a'.repeat(64),
      encryptedUrl: 'https://github.com/owner/releases/releases/download/v4.0.0/LeadRadar-payload-enc-4.0.0.bin',
      encryptedBytes: 1044,
      encryptedSha256: 'b'.repeat(64),
      releaseKeyWrapped: 'wrappedKeyFixtureBase64Value123456',
      revokedIds: ['c'.repeat(64)],
    };
    const raw = Buffer.from(JSON.stringify(release));
    const envelope = {
      payload: raw.toString('base64'),
      signature: sign('RSA-SHA256', raw, pair.privateKey).toString('base64'),
    };
    const verified = verifyEnvelope(envelope, trust);
    expect(verified.encryptedUrl).toBe(release.encryptedUrl);
    expect(verified.revokedIds).toEqual(release.revokedIds);
  });

  it('blocks API access with 402 when enforced without a license and unlocks after activation', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'lr-lic-gate-'));
    const prevDir = process.env.LEAD_RADAR_LICENSE_DIR;
    const prevReq = process.env.LEAD_RADAR_REQUIRE_LICENSE;
    process.env.LEAD_RADAR_LICENSE_DIR = tempDir;
    process.env.LEAD_RADAR_REQUIRE_LICENSE = '1';

    try {
      const { publicKey, privateKey, cmk } = generateLicenseKeyPair();
      const trust = { format: 'lead-radar-license-trust-v1' as const, licensePublicKey: publicKey };

      const app = express();
      app.get('/api/license/status', (_req, res) =>
        res.json(evaluateCurrentLicense({ trustOverride: trust, enforceOverride: true }).snapshot),
      );
      installLicenseMiddleware(app, { trustOverride: trust, enforceOverride: true });
      app.get('/api/dashboard', (_req, res) => res.json({ ok: true }));

      const server = app.listen(0, '127.0.0.1');
      await new Promise<void>((r) => server.once('listening', r));
      const { port } = server.address() as { port: number };

      try {
        const blocked = await fetch(`http://127.0.0.1:${port}/api/dashboard`);
        expect(blocked.status).toBe(402);

        const statusRes = await (await fetch(`http://127.0.0.1:${port}/api/license/status`)).json() as { hwidHash: string };
        const validToken = issueLicenseToken({
          lid: 'LIC-GATE-1',
          customer: 'Test Buyer',
          plan: 'pro',
          hwidHash: statusRes.hwidHash,
          days: 60,
          cmk,
          privateKeyPem: privateKey,
        });
        const activated = activateLicenseToken(validToken, { trustOverride: trust, enforceOverride: true });
        expect(activated.valid).toBe(true);

        const allowed = await fetch(`http://127.0.0.1:${port}/api/dashboard`);
        expect(allowed.status).toBe(200);
      } finally {
        await new Promise<void>((r) => server.close(() => r()));
      }
    } finally {
      if (prevDir === undefined) delete process.env.LEAD_RADAR_LICENSE_DIR;
      else process.env.LEAD_RADAR_LICENSE_DIR = prevDir;
      if (prevReq === undefined) delete process.env.LEAD_RADAR_REQUIRE_LICENSE;
      else process.env.LEAD_RADAR_REQUIRE_LICENSE = prevReq;
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe('multi-messenger outreach engine', () => {
  it('normalizes Iranian mobile numbers, parses pasted recipients, and renders variables + spintax', () => {
    expect(normalizeIranMobile('۰۹۱۲-۳۴۵-۶۷۸۹')).toBe('09123456789');
    expect(normalizeIranMobile('+989351112233')).toBe('09351112233');
    expect(normalizeIranMobile('02188776655')).toBeNull();
    expect(toInternational98('09123456789')).toBe('989123456789');

    expect(resolveSpintax('{سلام|درود} همکار', () => 0)).toBe('سلام همکار');
    expect(resolveSpintax('{سلام|درود} همکار', () => 0.99)).toBe('درود همکار');

    const msg = renderOutreachMessage(
      '{سلام|درود} {نام} در {شهر} ({دسته})',
      { title: 'فروشگاه پارس', city: 'تهران', category: 'موبایل' },
      () => 0,
    );
    expect(msg).toBe('سلام فروشگاه پارس در تهران (موبایل)');

    const parsed = parseRecipientInput('09120001122, شرکت الف, تهران\n۰۹۱۲۰۰۰۰۱۱۱\n09120001122, تکراری\n02144556677');
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.phone).toBe('09120001122');
    expect(parsed[0]?.title).toBe('شرکت الف');
    expect(parsed[1]?.phone).toBe('09120000111');
  });

  it('persists templates, campaigns, and syncs sent messages back to CRM leads', () => {
    ensureOutreachSchema();
    const starter = listOutreachTemplates();
    expect(starter.length).toBeGreaterThanOrEqual(4);

    const savedTpl = saveOutreachTemplate({ name: 'قالب تست خودکار', platform: 'telegram', body: 'سلام {نام}' });
    expect(savedTpl.name).toBe('قالب تست خودکار');

    const created = createOutreachCampaign({
      name: 'کمپین تست تلگرام',
      platform: 'telegram',
      templateBody: 'سلام {نام} از {شهر}',
      recipients: [
        { phone: '09129998877', title: 'فروشگاه تست', city: 'مشهد' },
        { phone: '09129998877', title: 'تکراری' },
      ],
    });
    expect(created.campaign.totalCount).toBe(1);
    expect(created.items[0]?.renderedText).toBe('سلام فروشگاه تست از مشهد');

    // Verify CRM sync on matching lead
    const proj = db.prepare("INSERT INTO projects (name, target_url, source, city, created_at, updated_at) VALUES ('p', 'https://example.com', 'generic', 'مشهد', datetime('now'), datetime('now'))").run();
    const leadInsert = db.prepare("INSERT INTO leads (project_id, source, title, phone, city, category, url, score, status, discovered_at) VALUES (?, 'generic', 'فروشگاه تست', '09129998877', 'مشهد', 'تست', 'https://example.com/1', 80, 'new', datetime('now'))").run(proj.lastInsertRowid);
    const leadId = Number(leadInsert.lastInsertRowid);
    const detail = getOutreachCampaign(created.campaign.id)!;
    syncOutreachToLeadCrm({ ...detail.items[0]!, leadId }, 'تلگرام وب');

    const updatedLead = db.prepare('SELECT status, note FROM leads WHERE id = ?').get(leadId) as { status: string; note: string };
    expect(updatedLead.status).toBe('contacted');
    expect(updatedLead.note).toContain('تلگرام وب');
    db.close();
    rmSync(isolatedTestDir, { recursive: true, force: true });
  });
});
