import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterAll, describe, expect, it } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'lead-radar-ai-'));
process.env.DATABASE_PATH = join(tempDir, 'ai.db');

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('optional BYO AI assist (Item 19)', () => {
  it('stays OFF by default, encrypts BYO API key at rest, never exposes plaintext, and requires human approval', async () => {
    const { db } = await import('../src/server/db.js');
    const { installAiAssistRoutes, classifyReplyPersian, suggestObjectionHandlingFa } = await import('../src/server/ai-assist.js');

    expect(classifyReplyPersian('لغو ارسال پیام').classification).toBe('opt-out');
    expect(classifyReplyPersian('بله علاقه‌مندم شرایط را بفرستید').classification).toBe('interested');
    expect(suggestObjectionHandlingFa('قیمت بالاست').responses.length).toBeGreaterThan(0);

    const app = express();
    app.use(express.json());
    installAiAssistRoutes(app);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      // Disabled by default -> 403
      const offRes = await fetch(`${base}/api/ai/lead-summary`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'کلینیک' }) });
      expect(offRes.status).toBe(403);

      // Cannot enable without privacy consent
      const noConsent = await fetch(`${base}/api/ai/config`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true, apiKey: 'sk-test-secret-123456' }) });
      expect(noConsent.status).toBe(400);

      // Enable with consent + BYO key -> encrypted at rest, never returned plaintext
      const secretKey = 'sk-byo-ultra-secret-987654321';
      const onRes = await fetch(`${base}/api/ai/config`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: true, privacyConsentAccepted: true, apiKey: secretKey }),
      });
      expect(onRes.status).toBe(200);
      const statusRaw = await (await fetch(`${base}/api/ai/status`)).text();
      expect(statusRaw).not.toContain(secretKey);

      const rawDbRow = db.prepare("SELECT value FROM app_settings WHERE key = 'ai_assist_config_v1'").get() as { value: string };
      expect(rawDbRow.value).not.toContain(secretKey);
      expect(rawDbRow.value).toContain('v1:');

      // Draft always requires human approval and never auto-sends
      const draft = await (await fetch(`${base}/api/ai/draft-first-message`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'کافه بهار', city: 'تهران', category: 'کافی‌شاپ' }),
      })).json() as { draft: string; requiresHumanApproval: boolean; autoSent: boolean };
      expect(draft.draft).toContain('کافه بهار');
      expect(draft.requiresHumanApproval).toBe(true);
      expect(draft.autoSent).toBe(false);
    } finally {
      server.close();
    }
  });
});
