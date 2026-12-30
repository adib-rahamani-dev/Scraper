import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { downloadResumable, isProtectedUserPath } from '../src/server/resumable-download.js';
import { recoverUpdate } from '../src/server/native-update-core.js';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-update-item5-'));

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('update reliability (Item 5)', () => {
  it('resumes interrupted HTTP Range downloads and verifies SHA-256', async () => {
    const content = Buffer.from('LeadRadarUpdatePayload-'.repeat(400));
    const expectedSha = createHash('sha256').update(content).digest('hex');

    const srv = createServer((req, res) => {
      const range = req.headers.range;
      if (range) {
        const match = range.match(/bytes=(\d+)-/);
        const start = match ? Number(match[1]) : 0;
        const slice = content.subarray(start);
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${content.length - 1}/${content.length}`,
          'Content-Length': String(slice.length),
          'Accept-Ranges': 'bytes',
        });
        res.end(slice);
        return;
      }
      res.writeHead(200, { 'Content-Length': String(content.length), 'Accept-Ranges': 'bytes' });
      res.end(content);
    });
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = (srv.address() as { port: number }).port;

    try {
      const target = join(tempDir, 'payload.zip');
      writeFileSync(`${target}.part`, content.subarray(0, 1200));

      const res = await downloadResumable(`http://127.0.0.1:${port}/payload.zip`, target, {
        maxBytes: 100_000,
        expectedSha256: expectedSha,
      });
      expect(res.resumedFromBytes).toBe(1200);
      expect(res.sha256).toBe(expectedSha);
      expect(readFileSync(target).equals(content)).toBe(true);
      expect(existsSync(`${target}.part`)).toBe(false);

      // Tampered SHA fails loudly and cleans .part
      const badTarget = join(tempDir, 'bad.zip');
      await expect(
        downloadResumable(`http://127.0.0.1:${port}/payload.zip`, badTarget, {
          maxBytes: 100_000,
          expectedSha256: '0'.repeat(64),
          maxAttempts: 1,
        }),
      ).rejects.toThrow('SHA-256');
    } finally {
      srv.close();
    }
  });

  it('protects user data, licenses, and profiles from deletion paths', () => {
    expect(isProtectedUserPath('data/lead-radar.db')).toBe(true);
    expect(isProtectedUserPath('data/license.lic')).toBe(true);
    expect(isProtectedUserPath('data\\.lr-clock-anchor')).toBe(true);
    expect(isProtectedUserPath('profiles/whatsapp/default')).toBe(true);
    expect(isProtectedUserPath('apps/4.0.0-20261201000000')).toBe(false);
    expect(isProtectedUserPath('updates/temp-123')).toBe(false);
  });

  it('recovers an interrupted update via automated rollback without touching licenses or profiles', async () => {
    const root = join(tempDir, 'install-root');
    const oldBuild = '4.0.0-20261201000000';
    const newBuild = '4.1.0-20261230000000';
    const tx = '11111111-2222-3333-4444-555555555555';
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    mkdirSync(join(root, 'apps', oldBuild), { recursive: true });
    mkdirSync(join(root, 'apps', newBuild), { recursive: true });
    mkdirSync(join(root, 'updates', tx, 'backup', 'extension'), { recursive: true });
    mkdirSync(join(root, 'updates', tx, 'backup', 'data'), { recursive: true });
    mkdirSync(join(root, 'extension'), { recursive: true });
    mkdirSync(join(root, 'data'), { recursive: true });
    mkdirSync(join(root, 'profiles', 'default'), { recursive: true });

    const trust = {
      format: 'lead-radar-update-trust-v1' as const,
      repository: 'adib-rahamani-dev/lead-radar-releases',
      publicKey,
      extensionId: 'abcdefghijklmnopqrstuvwxyzabcdef',
      manifestKey: 'TEST_KEY',
    };
    writeFileSync(join(root, 'apps', oldBuild, 'BUILD.json'), JSON.stringify({ version: '4.0.0', buildId: oldBuild }));
    writeFileSync(join(root, 'apps', oldBuild, 'update-public.json'), JSON.stringify(trust));
    writeFileSync(join(root, 'apps', newBuild, 'BUILD.json'), JSON.stringify({ version: '4.1.0', buildId: newBuild }));
    writeFileSync(join(root, 'current-app.txt'), oldBuild);

    // Backup extension & DB represent safe pre-update state
    writeFileSync(join(root, 'updates', tx, 'backup', 'extension', 'manifest.json'), JSON.stringify({ version: '4.0.0' }));
    writeFileSync(join(root, 'extension', 'manifest.json'), JSON.stringify({ version: '4.1.0-broken' }));
    writeFileSync(join(root, 'updates', tx, 'backup', 'data', 'lead-radar.db'), 'good-db-bytes');
    writeFileSync(join(root, 'data', 'lead-radar.db'), 'partial-broken-db');
    // License & browser profile must survive untouched
    writeFileSync(join(root, 'data', 'license.lic'), 'LR1.keep-me');
    writeFileSync(join(root, 'profiles', 'default', 'session.dat'), 'wa-session-keep');

    const releasePayload = {
      format: 'lead-radar-release-v1',
      version: '4.1.0',
      buildId: newBuild,
      url: `https://github.com/${trust.repository}/releases/download/v4.1.0/LeadRadar-payload-4.1.0.zip`,
      sha256: 'a'.repeat(64),
      bytes: 1000,
      changelog: 'نسخه آزمایشی',
    };
    const payloadBytes = Buffer.from(JSON.stringify(releasePayload), 'utf8');
    const envelope = {
      payload: payloadBytes.toString('base64'),
      signature: sign('RSA-SHA256', payloadBytes, privateKey).toString('base64'),
    };
    writeFileSync(join(root, 'updates', tx, 'update.json'), JSON.stringify(envelope));
    writeFileSync(
      join(root, 'update-plan.json'),
      JSON.stringify({ transaction: tx, oldBuild, newBuild, version: '4.1.0', control: null }),
    );
    // Avoid trying to spawn Windows LeadRadar.exe on Linux during unit test
    await recoverUpdate(root).catch(() => {});

    expect(readFileSync(join(root, 'current-app.txt'), 'utf8')).toBe(oldBuild);
    expect(JSON.parse(readFileSync(join(root, 'extension', 'manifest.json'), 'utf8')).version).toBe('4.0.0');
    expect(readFileSync(join(root, 'data', 'lead-radar.db'), 'utf8')).toBe('good-db-bytes');
    expect(readFileSync(join(root, 'data', 'license.lic'), 'utf8')).toBe('LR1.keep-me');
    expect(readFileSync(join(root, 'profiles', 'default', 'session.dat'), 'utf8')).toBe('wa-session-keep');
  });
});
