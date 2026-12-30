import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-pb-'));
process.env.DATABASE_PATH = join(tempDir, 'pb.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('local playbooks packs JSON import/export (Item 26)', () => {
  it('lists built-in versioned playbooks, validates/imports custom packs, and exports JSON', async () => {
    const { installPlaybooksRoutes } = await import('../src/server/playbooks-routes.js');
    const app = express();
    app.use(express.json());
    installPlaybooksRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const list = await (await fetch(`${base}/api/playbooks`)).json() as { localOnly: boolean; playbooks: Array<{ id: string }> };
      expect(list.localOnly).toBe(true);
      expect(list.playbooks.length).toBeGreaterThanOrEqual(3);

      const bad = await fetch(`${base}/api/playbooks/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'bad' }) });
      expect(bad.status).toBe(400);

      const custom = {
        schema: 'lead-radar-playbook-v1',
        id: 'shop-custom-1',
        version: '1.2.0',
        name: 'پلی‌بوک فروشگاه اختصاصی',
        industry: 'shop',
        descriptionFa: 'الگوی تست',
        steps: [{ step: 1, delayDays: 0, channel: 'whatsapp', script: 'سلام {{title}}' }],
        followUpTipFa: 'پیگیری محترمانه',
      };
      const imp = await fetch(`${base}/api/playbooks/import`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(custom) });
      expect(imp.status).toBe(201);

      const exp = await fetch(`${base}/api/playbooks/shop-custom-1/export`);
      expect(exp.status).toBe(200);
      expect(((await exp.json()) as { version: string }).version).toBe('1.2.0');
    } finally {
      server.close();
    }
  });
});
