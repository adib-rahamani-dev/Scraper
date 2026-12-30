import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-mob-'));
process.env.DATABASE_PATH = join(tempDir, 'mob.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('mobile companion PWA & secure LAN pairing (Item 25)', () => {
  it('redeems single-use 6-digit code and enforces viewer vs operator permissions', async () => {
    const { installMobileCompanionRoutes } = await import('../src/server/mobile-pairing.js');
    const app = express();
    app.use(express.json());
    installMobileCompanionRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const codeRes = await (await fetch(`${base}/api/mobile/pairing-code`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'viewer' }) })).json() as { code: string };
      expect(codeRes.code).toMatch(/^\d{6}$/);

      const paired = await (await fetch(`${base}/api/mobile/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: codeRes.code, deviceName: 'Phone' }) })).json() as { token: string; role: string };
      expect(paired.token).toMatch(/^lrm_/);

      // Single-use: second redeem must fail
      const reuse = await fetch(`${base}/api/mobile/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: codeRes.code }) });
      expect(reuse.status).toBe(401);

      // Viewer can read today queue
      const qRes = await fetch(`${base}/api/mobile/today-queue`, { headers: { 'x-mobile-token': paired.token } });
      expect(qRes.status).toBe(200);
      expect(((await qRes.json()) as { canAct: boolean }).canAct).toBe(false);

      // Viewer cannot complete reminder (403)
      const actRes = await fetch(`${base}/api/mobile/reminders/1/complete`, { method: 'POST', headers: { 'x-mobile-token': paired.token } });
      expect(actRes.status).toBe(403);
    } finally {
      server.close();
    }
  });
});
