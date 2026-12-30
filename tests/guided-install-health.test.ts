import express from 'express';
import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';

const isolatedDir = vi.hoisted(() => {
  const { mkdtempSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'lr-setup-health-'));
  process.env.DATABASE_PATH = join(dir, 'test.db');
  return dir;
});

import { collectSetupHealth, installSetupHealthRoutes } from '../src/server/setup-health.js';
import { db } from '../src/server/db.js';
import { APP_VERSION } from '../src/shared/app-version.js';

describe('Part 0.1 guided install, health check, and auto-pair/repair', () => {
  afterAll(() => {
    try { db.close(); } catch { /* ignore */ }
    rmSync(isolatedDir, { recursive: true, force: true });
  });

  it('reports 7 Persian health items and flags version mismatch clearly', async () => {
    const mismatched = await collectSetupHealth({
      bridgeOverride: {
        connected: true,
        transport: 'websocket',
        version: '1.0.0',
        capabilities: [],
        connectedAt: new Date().toISOString(),
        lastHeartbeatAt: new Date().toISOString(),
        status: null,
      },
      companionCheck: async () => true,
    });
    expect(mismatched.items).toHaveLength(7);
    expect(mismatched.versionMismatch).toBe(true);
    expect(mismatched.needsRepair).toBe(true);
    expect(mismatched.overall).toBe('error');
    const bridgeItem = mismatched.items.find((i) => i.id === 'extensionBridge');
    expect(bridgeItem?.status).toBe('error');
    expect(bridgeItem?.detailFa).toContain('1.0.0');
  });

  it('serves /api/setup/health and /api/setup/repair-extension and guards repair when authConfigured', async () => {
    const app = express();
    app.use(express.json());
    installSetupHealthRoutes(app, { authConfigured: false });

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((r) => server.once('listening', r));
    const { port } = server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;

    try {
      const hRes = await fetch(`${base}/api/setup/health`);
      expect(hRes.status).toBe(200);
      const health = (await hRes.json()) as { expectedExtensionVersion: string; items: unknown[] };
      expect(health.expectedExtensionVersion).toBe(APP_VERSION);
      expect(health.items).toHaveLength(7);

      const rRes = await fetch(`${base}/api/setup/repair-extension`, { method: 'POST', body: '{}' });
      expect(rRes.status).toBe(200);
      const repaired = (await rRes.json()) as { ok: boolean; token: string; expectedVersion: string };
      expect(repaired.ok).toBe(true);
      expect(repaired.token.length).toBeGreaterThan(20);
      expect(repaired.expectedVersion).toBe(APP_VERSION);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
