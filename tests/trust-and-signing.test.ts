import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it, vi } from 'vitest';

const isolatedDir = vi.hoisted(() => {
  const { mkdtempSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join: jn } = require('node:path');
  const dir = mkdtempSync(jn(tmpdir(), 'lr-trust-test-'));
  process.env.DATABASE_PATH = jn(dir, 'test.db');
  return dir;
});

// @ts-expect-error ESM script without declaration file
import { resolveSigningConfig, signWindowsExecutable } from '../scripts/sign-windows-binaries.mjs';
import { databaseBackup, runLiveBackupRestoreProof, verifySqliteBackupBuffer } from '../src/server/local-backup.js';
import { installTrustRoutes } from '../src/server/trust-routes.js';
import { createProject, createRun, db, insertLead } from '../src/server/db.js';

describe('Part 0.4 trust pack, backup proof, and Authenticode signing', () => {
  afterAll(() => {
    try { db.close(); } catch { /* ignore */ }
    rmSync(isolatedDir, { recursive: true, force: true });
  });

  it('ships a root proprietary LICENSE with Persian summary and data ownership guarantee', () => {
    const lic = readFileSync('LICENSE', 'utf8');
    expect(lic).toContain('مالکیت ۱۰۰٪ داده‌ها');
    expect(lic).toContain('Proprietary Commercial Software License Agreement');
    expect(lic).toContain('Vazirmatn');
  });

  it('enforces fail-loudly Authenticode signing rules for release vs dev builds', () => {
    // Release build MUST fail even if --allow-unsigned-dev is passed
    expect(() =>
      resolveSigningConfig({ LEAD_RADAR_RELEASE_BUILD: '1', LEAD_RADAR_ALLOW_UNSIGNED_DEV: '1' }, ['--allow-unsigned-dev']),
    ).toThrow('REQUIRED for release builds');

    // Non-release build without credentials MUST fail unless explicitly allowed
    expect(() => resolveSigningConfig({}, [])).toThrow('Missing Authenticode signing configuration');

    // Non-release explicit dev override returns unsigned-dev
    expect(resolveSigningConfig({}, ['--allow-unsigned-dev'])).toMatchObject({
      enabled: false,
      mode: 'unsigned-dev',
    });

    // Supports Cert Store thumbprint
    expect(resolveSigningConfig({ LEAD_RADAR_RELEASE_BUILD: '1', LEAD_RADAR_SIGN_THUMBPRINT: 'AA BB CC 11' }, [])).toMatchObject({
      enabled: true,
      mode: 'cert-store-thumbprint',
      thumbprint: 'AABBCC11',
    });

    // Supports ephemeral base64 PFX and invokes signtool sign + verify
    const dummyExe = join(isolatedDir, 'dummy.exe');
    writeFileSync(dummyExe, Buffer.from('MZdummy-binary'));
    const calls: string[][] = [];
    const res = signWindowsExecutable(dummyExe, {
      env: {
        LEAD_RADAR_RELEASE_BUILD: '1',
        LEAD_RADAR_SIGN_PFX_BASE64: Buffer.from('fake-pfx-data').toString('base64'),
        LEAD_RADAR_SIGN_PFX_PASSWORD: 'secret-password',
      },
      argv: [],
      platform: 'win32',
      execFileSyncImpl: (_cmd: string, args: string[]) => {
        calls.push(args);
        if (args[0] === 'sign') {
          const fIdx = args.indexOf('/f');
          expect(fIdx).toBeGreaterThan(-1);
          expect(existsSync(args[fIdx + 1]!)).toBe(true);
        }
      },
    });
    expect(res.signed).toBe(true);
    expect(res.mode).toBe('pfx-base64');
    expect(calls).toHaveLength(2);
    expect(calls[0]?.[0]).toBe('sign');
    expect(calls[1]?.[0]).toBe('verify');
    // Ephemeral PFX must have been deleted
    const fIdx = calls[0]!.indexOf('/f');
    expect(existsSync(calls[0]![fIdx + 1]!)).toBe(false);
  });

  it('proves live SQLite backup integrity and rejects corrupt files', async () => {
    const project = createProject({ name: 'پروژه تست اعتماد', targetUrl: 'https://example.ir', source: 'generic', city: 'تهران', keywords: ['تست'], maxPages: 5, delayMs: 15_000 });
    const run = createRun(project.id);
    insertLead({ projectId: project.id, runId: run.id, source: 'generic', title: 'کسب‌وکار آزمایشی', phone: '02188112233', city: 'تهران', category: 'خدمات', url: 'https://example.ir/a', score: 90, isBusiness: true });

    const proof = await runLiveBackupRestoreProof(db);
    expect(proof.ok).toBe(true);
    expect(proof.integrityCheck).toBe('ok');
    expect(proof.matchesLiveDb).toBe(true);
    expect(proof.requiredTablesPresent).toBe(true);
    expect(proof.tableCounts.leads).toBe(1);
    expect(proof.liveCounts.leads).toBe(1);
    expect(proof.sha256).toMatch(/^[0-9a-f]{64}$/);

    await expect(verifySqliteBackupBuffer(Buffer.from('not-a-sqlite-file-at-all-padding-'.repeat(5)))).rejects.toThrow('SQLite');
  });

  it('serves privacy manifest and backup proof endpoints via trust-routes', async () => {
    const app = express();
    const defaultJson = express.json({ limit: '2mb' });
    app.use((req, res, next) => (req.path === '/api/trust/verify-backup-file' ? next() : defaultJson(req, res, next)));
    installTrustRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((r) => server.once('listening', r));
    const { port } = server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;

    try {
      const mRes = await fetch(`${base}/api/trust/privacy-manifest`);
      expect(mRes.status).toBe(200);
      const manifest = (await mRes.json()) as { localOnlyByDefault: boolean; runtimeFlags: { agentApiEnabled: boolean; cloudRelayEnabled: boolean } };
      expect(manifest.localOnlyByDefault).toBe(true);
      expect(manifest.runtimeFlags.agentApiEnabled).toBe(false);
      expect(manifest.runtimeFlags.cloudRelayEnabled).toBe(false);

      const pRes = await fetch(`${base}/api/trust/backup-proof`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      expect(pRes.status).toBe(200);
      const proof = (await pRes.json()) as { ok: boolean; matchesLiveDb: boolean };
      expect(proof.ok).toBe(true);
      expect(proof.matchesLiveDb).toBe(true);

      const backupBuf = await databaseBackup(db);
      const vRes = await fetch(`${base}/api/trust/verify-backup-file`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ base64: backupBuf.toString('base64') }),
      });
      expect(vRes.status).toBe(200);
      expect(((await vRes.json()) as { ok: boolean }).ok).toBe(true);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
