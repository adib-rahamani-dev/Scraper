import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { describe, expect, it, vi } from 'vitest';

const isolatedDir = vi.hoisted(() => {
  const { mkdtempSync: mkd } = require('node:fs');
  const { tmpdir: td } = require('node:os');
  const { join: jn } = require('node:path');
  const dir = mkd(jn(td(), 'lr-v41-api-'));
  process.env.DATABASE_PATH = jn(dir, 'test.db');
  return dir;
});

import { clearAgentApiKey, installAgentApi, rotateAgentApiKey, setAgentApiEnabled } from '../src/server/agent-api.js';
import { db } from '../src/server/db.js';
import { ensureOutreachSchema } from '../src/server/outreach-db.js';

describe('full-featured /api/v1 agent API and OpenAPI spec', () => {
  it('serves OpenAPI 3.1 spec, stays disabled by default, always enforces Bearer key, and supports leads + outreach CRUD', async () => {
    ensureOutreachSchema();
    clearAgentApiKey();
    setAgentApiEnabled(false);

    const app = express();
    app.use(express.json());
    installAgentApi(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((r) => server.once('listening', r));
    const { port } = server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;

    try {
      // OpenAPI spec
      const specRes = await fetch(`${base}/api/openapi.json`);
      expect(specRes.status).toBe(200);
      const spec = (await specRes.json()) as { openapi: string; paths: Record<string, unknown> };
      expect(spec.openapi).toBe('3.1.0');
      expect(spec.paths['/leads']).toBeTruthy();
      expect(spec.paths['/outreach/send-one']).toBeTruthy();

      // Disabled by default -> 403
      const disabledRes = await fetch(`${base}/api/v1/capabilities`);
      expect(disabledRes.status).toBe(403);

      // Enabled without a key -> 401 (never open access)
      setAgentApiEnabled(true);
      const noKeyRes = await fetch(`${base}/api/v1/capabilities`);
      expect(noKeyRes.status).toBe(401);

      // Rotate key -> requires Bearer / x-api-key
      const { apiKey } = rotateAgentApiKey();
      const unauth = await fetch(`${base}/api/v1/leads`);
      expect(unauth.status).toBe(401);

      const authHeaders = { Authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' };

      // Bulk import leads
      const bulkRes = await fetch(`${base}/api/v1/leads/bulk`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          items: [
            { title: 'شرکت ایجنت ۱', phone: '09121112233', city: 'تهران', category: 'نرم‌افزار' },
            { title: 'شرکت ایجنت ۲', phone: '09352223344', city: 'اصفهان', category: 'طراحی' },
          ],
        }),
      });
      expect(bulkRes.status).toBe(201);
      const bulkJson = (await bulkRes.json()) as { saved: number };
      expect(bulkJson.saved).toBe(2);

      // Query leads
      const listRes = await fetch(`${base}/api/v1/leads?city=${encodeURIComponent('تهران')}`, { headers: authHeaders });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { total: number; items: Array<{ id: number; phone: string }> };
      expect(listJson.total).toBe(1);
      expect(listJson.items[0]?.phone).toBe('09121112233');

      // Create outreach campaign via Agent API
      const campRes = await fetch(`${base}/api/v1/outreach/campaigns`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          name: 'Agent API Test',
          platform: 'telegram',
          templateBody: 'سلام {نام}',
          recipients: [{ phone: '09121112233', title: 'شرکت ایجنت ۱', city: 'تهران' }],
          autoStart: false,
          firstMessageApproved: true,
        }),
      });
      expect(campRes.status).toBe(201);
      const campJson = (await campRes.json()) as { campaign: { id: number; totalCount: number } };
      expect(campJson.campaign.totalCount).toBe(1);
    } finally {
      clearAgentApiKey();
      setAgentApiEnabled(false);
      await new Promise<void>((r) => server.close(() => r()));
      db.close();
      rmSync(isolatedDir, { recursive: true, force: true });
    }
  });
});
