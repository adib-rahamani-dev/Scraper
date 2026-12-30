import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';
import { RotatingJsonLogger } from '../src/server/logger.js';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-obs-'));
process.env.DATABASE_PATH = join(tempDir, 'obs.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('observability: rotating logger, 7-point health, redacted support bundle (Item 6)', () => {
  it('rotates structured JSONL logs and strictly redacts sensitive fields', () => {
    const logger = new RotatingJsonLogger(join(tempDir, 'logs'), { maxBytes: 1200, maxFiles: 2 });
    for (let i = 0; i < 15; i++) {
      logger.info('worker', 'sample', `Calling 09123456789 mail user@example.com #${i}`, {
        apiKey: 'secret-value-1234',
        phone: '۰۹۱۲۳۴۵۶۷۸۹',
        step: i,
      });
    }
    expect(existsSync(logger.logFile)).toBe(true);
    expect(existsSync(`${logger.logFile}.1`)).toBe(true);
    expect(existsSync(`${logger.logFile}.3`)).toBe(false);

    const recent = logger.readRecent(10);
    expect(recent.length).toBeGreaterThan(0);
    const serialized = JSON.stringify(recent);
    expect(serialized).not.toContain('09123456789');
    expect(serialized).not.toContain('۰۹۱۲۳۴۵۶۷۸۹');
    expect(serialized).not.toContain('user@example.com');
    expect(serialized).not.toContain('secret-value-1234');
  });

  it('serves 7-point system health and redacted support bundle HTTP endpoints', async () => {
    const { db, databasePath } = await import('../src/server/db.js');
    const { installObservabilityRoutes } = await import('../src/server/observability.js');
    const logger = new RotatingJsonLogger(join(tempDir, 'bundle-logs'));
    logger.warn('crawler', 'test', 'Retry on 09120001122 with Bearer abcdefghij123456');

    const app = express();
    installObservabilityRoutes(app, {
      getDb: () => db,
      dbPath: databasePath,
      logger,
      companionUrl: 'http://127.0.0.1:49999', // unreachable, should degrade gracefully to warn
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const healthRes = await fetch(`${base}/api/observability/health`);
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as Record<string, unknown>;
      for (const key of ['server', 'companion', 'extension', 'sources', 'license', 'disk', 'queue']) {
        expect(health).toHaveProperty(key);
      }

      const bundleRes = await fetch(`${base}/api/observability/support-bundle`);
      expect(bundleRes.status).toBe(200);
      expect(bundleRes.headers.get('content-disposition')).toContain('redacted.json');
      const raw = await bundleRes.text();
      expect(raw).not.toContain('09120001122');
      expect(raw).not.toContain('abcdefghij123456');
      const parsed = JSON.parse(raw);
      expect(parsed.redacted).toBe(true);
      expect(parsed.schema).toBe('lead-radar-support-bundle-v1');
      expect(parsed.recentLogs.length).toBe(1);
    } finally {
      server.close();
    }
  });
});
